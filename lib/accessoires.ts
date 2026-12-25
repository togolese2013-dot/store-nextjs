import type mysql from "mysql2/promise";
import { db, getProductsByIds } from "./db";
import { CreanceError, inTransaction } from "./creances";
import type { Product } from "./utils";

// Accessories that go with a product: chosen on its page of the admin, shown on the website
// and proposed during a sale.

export const ACCESSOIRES_MAX = 12;

export interface ProduitSimple { id: number; nom: string; reference: string }

let schemaReady: Promise<void> | null = null;

export function ensureAccessoiresSchema(): Promise<void> {
  schemaReady ??= db.execute(`
    CREATE TABLE IF NOT EXISTS produit_accessoires (
      produit_id    INT NOT NULL,
      accessoire_id INT NOT NULL,
      ordre         INT NOT NULL DEFAULT 0,
      PRIMARY KEY (produit_id, accessoire_id),
      INDEX idx_pa_accessoire (accessoire_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `).then(() => undefined).catch(err => { schemaReady = null; throw err; });
  return schemaReady;
}

const simple = (r: mysql.RowDataPacket): ProduitSimple => ({ id: Number(r.id), nom: String(r.nom).trim(), reference: String(r.reference ?? "") });

export async function getAccessoires(produitId: number): Promise<ProduitSimple[]> {
  await ensureAccessoiresSchema();
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT p.id, p.nom, p.reference FROM produit_accessoires a JOIN produits p ON p.id = a.accessoire_id
     WHERE a.produit_id = ? ORDER BY a.ordre, p.nom`, [produitId]
  );
  return rows.map(simple);
}

/** Products that can be chosen. */
export async function listProduitsSimples(): Promise<ProduitSimple[]> {
  const [rows] = await db.query<mysql.RowDataPacket[]>("SELECT id, nom, reference FROM produits WHERE actif = 1 ORDER BY nom");
  return rows.map(simple);
}

export async function setAccessoires(produitId: number, ids: number[]): Promise<{ avant: string[]; apres: string[] }> {
  const wanted = [...new Set(ids)];
  if (wanted.length > ACCESSOIRES_MAX) throw new CreanceError(`Choisissez ${ACCESSOIRES_MAX} accessoires au plus.`);
  if (wanted.includes(produitId)) throw new CreanceError("Un produit ne peut pas être son propre accessoire.");
  const avant = await getAccessoires(produitId);
  await inTransaction(async conn => {
    // Locked, so that two saves of the same product do not mix
    const [[produit]] = await conn.execute<mysql.RowDataPacket[]>("SELECT id FROM produits WHERE id = ? FOR UPDATE", [produitId]);
    if (!produit) throw new CreanceError("Ce produit n'existe plus.", 404);
    if (wanted.length) {
      const [found] = await conn.query<mysql.RowDataPacket[]>("SELECT id FROM produits WHERE id IN (?)", [wanted]);
      if (found.length !== wanted.length) throw new CreanceError("Un accessoire n'existe plus : retirez-le.", 409);
    }
    await conn.execute("DELETE FROM produit_accessoires WHERE produit_id = ?", [produitId]);
    if (wanted.length) {
      await conn.query("INSERT INTO produit_accessoires (produit_id, accessoire_id, ordre) VALUES ?", [wanted.map((id, i) => [produitId, id, i])]);
    }
  });
  return { avant: avant.map(a => a.nom), apres: (await getAccessoires(produitId)).map(a => a.nom) };
}

/** Accessories of every product, for the sale screen: `{ product: [accessories] }`. */
export async function getTousAccessoires(): Promise<Record<number, number[]>> {
  await ensureAccessoiresSchema();
  const [rows] = await db.query<mysql.RowDataPacket[]>("SELECT produit_id, accessoire_id FROM produit_accessoires ORDER BY produit_id, ordre");
  const map: Record<number, number[]> = {};
  for (const r of rows) (map[Number(r.produit_id)] ??= []).push(Number(r.accessoire_id));
  return map;
}

/** Accessories shown on the page of a product of the website, visible ones only. */
export async function getAccessoiresDuSite(produitId: number): Promise<Product[]> {
  const ids = (await getAccessoires(produitId)).map(a => a.id);
  const products = await getProductsByIds(ids);
  return ids.flatMap(id => products.find(p => p.id === id) ?? []);
}
