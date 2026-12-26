import type { Request, Response } from "express";
import type mysql from "mysql2/promise";
import { db } from "@/lib/db";
import { noterAction } from "@/lib/journal";
import { ACTIONS } from "@/lib/journal-regles";
import { getSession } from "./auth";
import { notifierActivite } from "./notifications";
import { surveiller } from "./surveillance";

// Notes every change made in the admin, once it has succeeded. Called by admin-policy.ts, so
// that no route can be forgotten. Values are only copied for the columns listed here: passwords,
// keys and personal details never reach the history.

type Ligne = Record<string, unknown>;

/** Table of what the address names; its row is read before and after the change. */
const TABLES: [RegExp, string][] = [
  [/^\/products\/:productId\/variants\/:id/, "product_variants"],
  [/^\/(products|accessoires)\/:/,   "produits"],
  [/^\/categories\/:id/,             "categories"],
  [/^\/marques\/:id/,                "marques"],
  [/^\/entrepots\/:id/,              "entrepots"],
  [/^\/packs\/:id/,                  "packs"],
  [/^\/fournisseurs\/:id/,           "fournisseurs"],
  [/^\/achats\/:id/,                 "achats"],
  [/^\/ventes\/factures\/:id/,       "factures"],
  [/^\/creances\/:id/,               "factures"],
  [/^\/ventes\/devis\/:id/,          "devis"],
  [/^\/finance\/:id/,                "finance_entries"],
  [/^\/livraisons\/:id/,             "livraisons_ventes"],
  [/^\/boutique-clients\/:id/,       "boutique_clients"],
  [/^\/fidelite\/:id/,               "boutique_clients"],
  [/^\/commerciaux\/:id/,            "commerciaux"],
  [/^\/orders\/:id/,                 "orders"],
  [/^\/clients\/:id/,                "clients"],
  [/^\/delivery-zones\/:id/,         "delivery_zones"],
  [/^\/users\/:id/,                  "admin_users"],
  [/^\/team\/:id/,                   "utilisateurs"],
];

/** Columns and fields whose value may be copied. */
const VALEURS: Record<string, string> = {
  nom: "Nom", reference: "Référence", prix_unitaire: "Prix", prix: "Prix", prix_entrepot: "Prix du fournisseur", remise: "Remise",
  stock_magasin: "Stock magasin", stock_boutique: "Stock boutique", stock: "Stock", stock_minimum: "Alerte sous", quantite: "Quantité",
  montant: "Montant", total: "Total", statut: "Statut", status: "Statut", statut_paiement: "Paiement", type: "Type", motif: "Motif",
  actif: "Actif", neuf: "Nouveau", taux_commission: "Commission", taux: "Commission", objectif: "Objectif", mois: "Mois",
  date_echeance: "Échéance", role: "Rôle", poste: "Poste", code: "Code", valeur: "Valeur", points: "Points", decision: "Décision",
  accepter: "Acceptée", recu: "Reçu", compte: "Montant compté",
};
/** Columns whose change is told, never their value. */
const SANS_VALEUR: Record<string, string> = {
  permissions: "Droits modifiés", password_hash: "Mot de passe changé", mot_de_passe: "Mot de passe changé",
  telephone: "Téléphone modifié", email: "E-mail modifié", adresse: "Adresse modifiée", username: "Nom d'utilisateur modifié",
  description: "Description modifiée", description_longue: "Description modifiée", image_url: "Photo modifiée", images_json: "Photos modifiées",
  categorie_id: "Catégorie modifiée", marque_id: "Marque modifiée", items: "Articles modifiés",
};

const texte = (value: unknown): string => {
  if (value === null || value === undefined || value === "") return "vide";
  if (typeof value === "boolean") return value ? "oui" : "non";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const n = typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : value;
  return typeof n === "number" ? n.toLocaleString("fr-FR").replace(/[\u202f\u00a0]/g, " ") : String(value).slice(0, 120);
};
const same = (a: unknown, b: unknown) => (typeof a === "object" || typeof b === "object" ? JSON.stringify(a) === JSON.stringify(b) : a === b);
const nomDe = (row: Ligne | null | undefined): string | null => {
  const value = row?.nom ?? row?.reference ?? row?.client_nom ?? row?.code ?? row?.titre;
  return typeof value === "string" && value.trim() ? value.trim() : null;
};

async function lire(table: string, id: unknown): Promise<Ligne | null> {
  if (!/^\d+$/.test(String(id))) return null;
  try {
    const [[row]] = await db.query<mysql.RowDataPacket[]>(`SELECT * FROM \`${table}\` WHERE id = ?`, [Number(id)]);
    return row ?? null;
  } catch {
    return null; // the history is told without the name
  }
}

function comparer(avant: Ligne, apres: Ligne): string[] {
  const details = Object.keys(avant).filter(k => !same(avant[k], apres[k])).flatMap(k =>
    Object.hasOwn(VALEURS, k) ? [`${VALEURS[k]} : ${texte(avant[k])} → ${texte(apres[k])}`] : Object.hasOwn(SANS_VALEUR, k) ? [SANS_VALEUR[k]] : []);
  return [...new Set(details)];
}

function saisie(body: unknown): string[] {
  if (!body || typeof body !== "object" || Array.isArray(body)) return [];
  return Object.entries(body).flatMap(([k, v]) =>
    k !== "nom" && (k !== "compte" || typeof v === "number") && Object.hasOwn(VALEURS, k) && ["string", "number", "boolean"].includes(typeof v) && v !== "" ? [`${VALEURS[k]} : ${texte(v)}`] : []);
}

/**
 * A route may tell its own change better: `res.locals.journal = { cible, details }`, and
 * `res.locals.annonce` (Annonce) for the words of the notification alone.
 */
interface Precision { cible?: string | null; details?: string[] }

/**
 * To call before the route runs. Resolves once the previous state is read, then writes the line
 * when the answer has left. Never throws.
 */
export async function suivre(action: string, req: Request, res: Response): Promise<void> {
  const connue = ACTIONS[action];
  if (connue === null) return;
  try {
    const session = await getSession(req); // before the change, which may sign this account out
    if (!session) return;
    const path  = action.slice(action.indexOf(" ") + 1);
    const table = TABLES.find(([pattern]) => pattern.test(path))?.[1];
    const id    = req.params.id ?? req.params.productId;
    const avant = table ? await lire(table, id) : null;

    let reponse: Ligne | null = null;
    const json = res.json.bind(res);
    res.json = body => { if (body && typeof body === "object") reponse = body as Ligne; return json(body); };

    res.on("finish", () => {
      if (res.statusCode >= 400) return;
      (async () => {
        const body      = (req.body ?? {}) as Ligne;
        const precision = (res.locals.journal ?? {}) as Precision;
        const apres     = avant && table ? await lire(table, id) : null;
        const produit   = !avant && body.produit_id ? await lire("produits", body.produit_id) : null;
        const auteur = { compte: session.role === "staff" ? "staff" as const : "admin" as const, auteur_id: Number(session.id), auteur_nom: session.nom || session.username };
        const cible  = precision.cible ?? nomDe(avant) ?? nomDe(produit) ?? nomDe(body) ?? nomDe(reponse);
        const domaine = connue?.[0] ?? "reglages";
        // Settings hold keys: only the fact that they changed is noted
        const details = precision.details ?? (action === "post /settings" ? [] : avant && apres && !same(avant, apres) && !req.method.startsWith("POST") ? comparer(avant, apres) : saisie(body));
        await noterAction({ ...auteur, domaine, action, cible, details });
        void notifierActivite({ auteur: { compte: auteur.compte, id: auteur.auteur_id, nom: auteur.auteur_nom }, action, domaine, cible, details, id: id ?? (reponse as Ligne | null)?.id, annonce: res.locals.annonce });
        await surveiller({ auteur, action, cible, avant, apres, body });
      })().catch(err => console.error("[journal]", action, err instanceof Error ? err.message : err));
    });
  } catch (err) {
    console.error("[journal]", action, err instanceof Error ? err.message : err);
  }
}
