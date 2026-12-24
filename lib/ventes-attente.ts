import type mysql from "mysql2/promise";
import { db } from "./db";
import { CreanceError } from "./creances";
import { ensureVentesSchema, type Actor } from "./ventes";

// Sales put aside while another customer is served. They hold no stock: it is checked again
// when the sale is saved. A held sale is removed by the sale itself (see insertVente).

export interface VenteAttente {
  id:         number;
  vendeur:    string;
  client_nom: string;
  articles:   number;
  total:      number;
  contenu:    unknown; // state of the sale page, given back as it was
  created_at: string;
}

export async function listAttente(): Promise<VenteAttente[]> {
  await ensureVentesSchema();
  const [rows] = await db.query<mysql.RowDataPacket[]>("SELECT * FROM ventes_attente ORDER BY id DESC LIMIT 50");
  return rows.map(r => ({
    id: Number(r.id), vendeur: r.vendeur_nom, client_nom: r.client_nom, articles: Number(r.articles), total: Number(r.total),
    contenu: typeof r.contenu === "string" ? JSON.parse(r.contenu) : r.contenu, created_at: r.created_at,
  }));
}

/** `id`: held sale that was resumed and is put aside again. */
export async function mettreEnAttente(
  data: { id: number | null; client_nom: string; articles: number; total: number; contenu: unknown }, actor: Actor
): Promise<void> {
  await ensureVentesSchema();
  const contenu = JSON.stringify(data.contenu);
  if (data.id) {
    const [result] = await db.execute<mysql.ResultSetHeader>(
      "UPDATE ventes_attente SET client_nom = ?, articles = ?, total = ?, contenu = ? WHERE id = ?",
      [data.client_nom, data.articles, data.total, contenu, data.id]
    );
    if (result.affectedRows === 0) throw new CreanceError("Cette vente en attente a déjà été enregistrée ou supprimée.", 409);
    return;
  }
  await db.execute(
    "INSERT INTO ventes_attente (vendeur_nom, client_nom, articles, total, contenu) VALUES (?,?,?,?,?)",
    [actor.nom, data.client_nom, data.articles, data.total, contenu]
  );
}

export async function supprimerAttente(id: number): Promise<void> {
  await ensureVentesSchema();
  await db.execute("DELETE FROM ventes_attente WHERE id = ?", [id]);
}
