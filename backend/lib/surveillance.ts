import type mysql from "mysql2/promise";
import { db } from "@/lib/db";
import { noterAction } from "@/lib/journal";
import { libelleAction } from "@/lib/journal-regles";
import type { Compte } from "@/lib/ventes";
import { notifier } from "./notifications";

// Suspicious deletions: several in a row, at night, or a sale already paid. Each one is written
// in the history and sent to the administrators, except the author.

const RAFALE = 3, MINUTES = 10;
/** Togo is on UTC, like the server */
const estNuit = (heure: number) => heure >= 21 || heure < 6;

type Alerte = "rafale" | "nuit" | "payee";
type Ligne  = Record<string, unknown> | null;

interface Fait {
  auteur: { compte: Compte; auteur_id: number; auteur_nom: string };
  action: string;
  cible:  string | null;
  avant:  Ligne;
  apres:  Ligne;
  body:   Record<string, unknown>;
}

async function compter(auteur: Fait["auteur"], motif: string): Promise<number> {
  const [[row]] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT COUNT(*) AS n FROM journal_actions WHERE compte = ? AND auteur_id = ? AND action LIKE ? AND created_at > NOW() - INTERVAL ${MINUTES} MINUTE`,
    [auteur.compte, auteur.auteur_id, motif]);
  return Number(row.n);
}

async function examiner({ auteur, action, cible, avant, apres, body }: Fait): Promise<void> {
  const supprime = action.startsWith("delete ");
  const vente    = /\/(ventes\/factures|orders)\/:id$/.test(action);
  const payee    = vente && avant !== null && !["non_paye", "", "null"].includes(String(avant.statut_paiement ?? ""));
  // A sale says it in `statut`, an order in `status`
  const estAnnulee = (l: Ligne) => l?.statut === "annule" || l?.status === "cancelled";
  const annulee  = vente && !supprime && !estAnnulee(avant) && estAnnulee(apres);
  if (!supprime && !annulee) return;

  const alertes: [Alerte, string][] = [];
  if (payee) alertes.push(["payee", `${auteur.auteur_nom} a ${supprime ? "supprimé" : "annulé"} la vente payée ${cible ?? ""}`.trim()]);
  if (supprime) {
    const ids = Array.isArray(body.ids) ? body.ids.length : 1; // several cash entries at once
    const n   = await compter(auteur, "delete %") - 1 + ids;
    if (n >= RAFALE && !await compter(auteur, "alerte rafale")) alertes.push(["rafale", `${auteur.auteur_nom} a fait ${n} suppressions en moins de ${MINUTES} minutes`]);
    if (estNuit(new Date().getUTCHours()) && !await compter(auteur, "alerte nuit")) {
      alertes.push(["nuit", `${auteur.auteur_nom}, ${libelleAction(action).toLowerCase()}${cible ? ` : ${cible}` : ""}`]);
    }
  }
  for (const [type, texte] of alertes) {
    await noterAction({ ...auteur, domaine: "alertes", action: `alerte ${type}`, cible, details: type === "payee" ? [] : [texte] });
    await notifier("securite", { titre: libelleAction(`alerte ${type}`), texte, url: "/admin/journal", tag: `alerte-${type}-${auteur.compte}-${auteur.auteur_id}` },
      { compte: auteur.compte, id: auteur.auteur_id });
  }
}

/** One at a time: two deletions finishing together must not give the same alert twice. */
let file: Promise<void> = Promise.resolve();
export function surveiller(fait: Fait): Promise<void> {
  return file = file.then(() => examiner(fait)).catch(err => console.error("[surveillance]", err));
}
