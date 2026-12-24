import type mysql from "mysql2/promise";
import { db } from "./db";
import { CreanceError } from "./creances";
import { ensureVentesSchema, type Actor } from "./ventes";

// Discounts above the limit: the seller asks, an administrator answers from any screen.

export type DemandeStatut = "en_attente" | "acceptee" | "refusee" | "utilisee";

export interface DemandeRemise {
  id:         number;
  vendeur:    string;
  client_nom: string;
  sous_total: number;
  remise:     number;
  motif:      string;
  statut:     DemandeStatut;
  created_at: string;
}

/** An answer, or the lack of one, is only good for the day. */
const RECENT_SQL = "created_at >= NOW() - INTERVAL 24 HOUR";

const toDemande = (r: mysql.RowDataPacket): DemandeRemise => ({
  id: Number(r.id), vendeur: r.vendeur_nom, client_nom: r.client_nom, sous_total: Number(r.sous_total),
  remise: Number(r.remise), motif: r.motif, statut: r.statut, created_at: r.created_at,
});

export async function demanderRemise(
  data: { client_nom: string; sous_total: number; remise: number; motif: string }, actor: Actor
): Promise<number> {
  await ensureVentesSchema();
  // A new request replaces the one still waiting
  await db.execute(
    "DELETE FROM vente_remises WHERE vendeur_id = ? AND vendeur_compte <=> ? AND statut = 'en_attente'", [actor.id, actor.compte ?? null]
  );
  const [result] = await db.execute<mysql.ResultSetHeader>(
    "INSERT INTO vente_remises (vendeur_id, vendeur_compte, vendeur_nom, client_nom, sous_total, remise, motif) VALUES (?,?,?,?,?,?,?)",
    [actor.id, actor.compte ?? null, actor.nom, data.client_nom, data.sous_total, data.remise, data.motif]
  );
  return result.insertId;
}

export async function listDemandes(): Promise<DemandeRemise[]> {
  await ensureVentesSchema();
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT * FROM vente_remises WHERE statut = 'en_attente' AND ${RECENT_SQL} ORDER BY id LIMIT 50`
  );
  return rows.map(toDemande);
}

export async function getDemande(id: number, actor: Actor): Promise<DemandeRemise> {
  await ensureVentesSchema();
  const [[row]] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT * FROM vente_remises WHERE id = ? AND vendeur_id = ? AND vendeur_compte <=> ? AND ${RECENT_SQL}`, [id, actor.id, actor.compte ?? null]
  );
  if (!row) throw new CreanceError("Cette demande n'existe plus.", 404);
  return toDemande(row);
}

export async function repondreDemande(id: number, accepter: boolean, actor: Actor): Promise<void> {
  await ensureVentesSchema();
  const [result] = await db.execute<mysql.ResultSetHeader>(
    `UPDATE vente_remises SET statut = ?, decide_par = ?, decide_le = NOW() WHERE id = ? AND statut = 'en_attente' AND ${RECENT_SQL}`,
    [accepter ? "acceptee" : "refusee", actor.nom, id]
  );
  if (result.affectedRows === 0) throw new CreanceError("Cette demande a déjà reçu une réponse ou n'est plus valable.", 409);
}

/** Consumes an agreement: once, by the seller who asked, for no more than what was agreed. */
export async function utiliserDemande(
  conn: mysql.PoolConnection, id: number, vente: { facture_id: number; vendeur: Actor; reduction: number; catalogue: number }
): Promise<void> {
  const [[d]] = await conn.execute<mysql.RowDataPacket[]>(
    `SELECT statut, sous_total, remise FROM vente_remises
     WHERE id = ? AND vendeur_id = ? AND vendeur_compte <=> ? AND ${RECENT_SQL} FOR UPDATE`,
    [id, vente.vendeur.id, vente.vendeur.compte ?? null]
  );
  if (d?.statut !== "acceptee") throw new CreanceError("La remise n'a pas (ou plus) l'accord d'un responsable.", 403);
  if (vente.reduction - Number(d.remise) > 0.01 || Number(d.sous_total) - vente.catalogue > 0.01) {
    throw new CreanceError("La vente a changé depuis l'accord. Refaites la demande de remise.", 409);
  }
  await conn.execute("UPDATE vente_remises SET statut = 'utilisee', facture_id = ? WHERE id = ?", [vente.facture_id, id]);
}
