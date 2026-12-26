import type { AccessRule } from "./admin-access";
import { CAISSE_RULE } from "./caisse-acces";
import type { Domaine } from "./journal-regles";

export type TypeNotification = "commande" | "message" | "remise" | "stock" | "securite" | "caisse"
  | "act_ventes" | "act_argent" | "act_stock" | "act_presence" | "act_autres";

/** Notifications sent to the phones and computers of the team, and who may receive each. */
export const NOTIFICATIONS: Record<TypeNotification, { label: string; rule: AccessRule }> = {
  commande: { label: "Nouvelle commande",     rule: ["store:orders"] },
  message:  { label: "Message WhatsApp",      rule: ["boutique:whatsapp"] },
  remise:   { label: "Remise à valider",      rule: "admins" },
  stock:    { label: "Stock bas en boutique", rule: ["boutique:stock-boutique"] },
  caisse:   { label: "Argent de la caisse, à remettre ou reçu", rule: CAISSE_RULE },
  securite: { label: "Alerte de sécurité",    rule: "admins" },
  // What the others do in the admin
  act_ventes:   { label: "Activité : ventes et proformas",        rule: "admins" },
  act_argent:   { label: "Activité : encaissements et dépenses",  rule: "admins" },
  act_stock:    { label: "Activité : stock et produits",          rule: "admins" },
  act_presence: { label: "Activité : présence",                   rule: "admins" },
  act_autres:   { label: "Activité : clients, commandes, équipe", rule: "admins" },
};

/** Already told by a notification of its own. */
const DEJA_DITES = ["post /orders", "post /ventes/remises"];

/** Actions on one sale that is still there afterwards. */
const SUR_UNE_VENTE = [
  "post /ventes/factures", "patch /ventes/factures/:id", "post /ventes/factures/:id/retour",
  "post /creances/:id/paiement", "post /creances/:id/echeance",
];

/** Notification of an action of the history, and the page where to see it. Null: none. */
export function activiteDe(action: string, domaine: Domaine, id?: unknown): { type: TypeNotification; url: string } | null {
  if (DEJA_DITES.includes(action) || domaine === "alertes" || domaine === "connexions") return null;
  if (action.includes(" /presence/")) return { type: "act_presence", url: "/admin/presence" };
  const vente = SUR_UNE_VENTE.includes(action) && /^[1-9]\d*$/.test(String(id)) ? `/admin/ventes/${id}` : null;
  switch (domaine) {
    case "ventes":   return { type: "act_ventes", url: vente ?? "/admin/ventes" };
    case "argent":   return { type: "act_argent", url: vente ?? "/admin/finance" };
    case "stock":
    case "produits": return { type: "act_stock",  url: "/admin/journal" };
    default:         return { type: "act_autres", url: "/admin/journal" };
  }
}

export const isTypeNotification = (value: unknown): value is TypeNotification =>
  typeof value === "string" && Object.hasOwn(NOTIFICATIONS, value);

/** What a notification says in place of the words of the history. `titre` follows the name of the author. */
export interface Annonce { titre: string; texte: string }

const MODES: Record<string, string> = { especes: "espèces", mix_by_yas: "Mixx by Yas", tmoney: "Mixx by Yas", moov_money: "Moov Money", virement_bancaire: "virement" };
const ARTICLES_MAX = 2, NOM_MAX = 45;
const francs = (n: number) => `${Math.round(n).toLocaleString("fr-FR").replace(/[\u202f\u00a0]/g, " ")} F`;
const abrege = (nom: string) => {
  const court = nom.replace(/\s+/g, " ").trim();
  return court.length > NOM_MAX ? `${court.slice(0, NOM_MAX - 1).trimEnd()}…` : court;
};

/** A phone only shows a few lines: amount, customer and articles come first. */
export function annonceVente(vente: {
  client: string; reference: string; total: number; remise: number;
  items: { nom: string; qty: number }[]; paiements: { mode: string; montant: number }[];
}): Annonce {
  const { client, reference, total, remise, items, paiements } = vente;
  const autres = items.length - ARTICLES_MAX;
  const paye   = paiements.reduce((sum, p) => sum + p.montant, 0);
  const modes  = [...new Set(paiements.filter(p => p.montant > 0).map(p => MODES[p.mode] ?? p.mode))].join(" et ");
  const reglement = paye <= 0 && total > 0 ? "À crédit, rien de payé"
    : paye < total ? `Acompte ${francs(paye)} (${modes}), reste ${francs(total - paye)}`
    : modes ? `Payé : ${modes}` : "Payé";
  return {
    titre: `vente de ${francs(total)}`,
    texte: [
      [client.trim(), ...items.slice(0, ARTICLES_MAX).map(i => `${i.qty} × ${abrege(i.nom)}`)].join(" · ")
        + (autres > 0 ? ` + ${autres} autre${autres > 1 ? "s" : ""}` : ""),
      `${reglement}${remise > 0 ? ` · Remise ${francs(remise)}` : ""} · ${reference}`,
    ].join("\n"),
  };
}
