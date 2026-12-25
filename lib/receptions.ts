import type mysql from "mysql2/promise";
import { CreanceError, inTransaction } from "./creances";
import { db } from "./db";

// Goods of a purchase, received line by line and in several times. Only what arrives in good
// condition enters the stock of the warehouse; damaged articles are counted, never stocked.

let schemaReady: Promise<void> | null = null;
export function ensureReceptionsSchema(): Promise<void> {
  schemaReady ??= (async () => {
    // NULL: purchase received before the lines were counted
    for (const colonne of ["quantite_recue", "quantite_abimee"]) {
      await db.execute(`ALTER TABLE achat_items ADD COLUMN ${colonne} INT NULL`).catch(err => { if (err.code !== "ER_DUP_FIELDNAME") throw err; });
    }
  })().catch(err => { schemaReady = null; throw err; });
  return schemaReady;
}

export interface LigneReception {
  id:         number;
  produit_id: number | null;
  nom:        string;
  reference:  string;
  quantite:   number;
  recue:      number;
  abimee:     number;
  /** The product keeps its stock by variant: say which one arrives */
  variantes:  { id: number; nom: string; reference: string }[];
}

export async function lireReception(achatId: number): Promise<LigneReception[]> {
  await ensureReceptionsSchema();
  const [lignes] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT ai.id, ai.produit_id, ai.designation, ai.quantite, ai.quantite_recue, ai.quantite_abimee, p.reference
     FROM achat_items ai LEFT JOIN produits p ON p.id = ai.produit_id WHERE ai.achat_id = ? ORDER BY ai.id`, [achatId]);
  const produits = lignes.flatMap(l => l.produit_id ?? []);
  const [variantes] = produits.length === 0 ? [[]] : await db.query<mysql.RowDataPacket[]>(
    "SELECT id, produit_id, nom, reference_sku FROM product_variants WHERE produit_id IN (?) ORDER BY nom", [produits]);
  return lignes.map(l => ({
    id: Number(l.id), produit_id: l.produit_id ? Number(l.produit_id) : null, nom: String(l.designation), reference: String(l.reference ?? ""),
    quantite: Number(l.quantite), recue: Number(l.quantite_recue ?? 0), abimee: Number(l.quantite_abimee ?? 0),
    variantes: variantes.filter(v => v.produit_id === l.produit_id).map(v => ({ id: Number(v.id), nom: String(v.nom), reference: String(v.reference_sku ?? "") })),
  }));
}

export interface Arrivage { id: number; variant_id: number | null; recue: number; abimee: number }

/** Adds what has just arrived. `clore`: nothing more is expected, even if articles are missing. */
export async function recevoirAchat(achatId: number, arrivages: Arrivage[], clore: boolean, adminId: number): Promise<{ reference: string; details: string[]; termine: boolean }> {
  await ensureReceptionsSchema();
  return inTransaction(async conn => {
    const [[achat]] = await conn.execute<mysql.RowDataPacket[]>("SELECT reference, statut FROM achats WHERE id = ? FOR UPDATE", [achatId]);
    if (!achat) throw new CreanceError("Achat introuvable.", 404);
    if (achat.statut !== "en_attente") throw new CreanceError("Cet achat est déjà reçu.", 409);
    const [lignes] = await conn.execute<mysql.RowDataPacket[]>(
      "SELECT id, produit_id, designation, quantite, COALESCE(quantite_recue, 0) AS recue, COALESCE(quantite_abimee, 0) AS abimee FROM achat_items WHERE achat_id = ? ORDER BY id FOR UPDATE", [achatId]);
    const parId   = new Map(lignes.map(l => [Number(l.id), l]));
    const details: string[] = [];

    for (const a of arrivages) {
      const ligne = parId.get(a.id);
      if (!ligne) throw new CreanceError("Un article de cet achat a changé. Rouvrez la réception.", 409);
      if (a.recue + a.abimee === 0) continue;
      const reste = Number(ligne.quantite) - Number(ligne.recue) - Number(ligne.abimee);
      if (a.recue + a.abimee > reste) {
        throw new CreanceError(`« ${ligne.designation} » : il reste ${Math.max(0, reste)} à recevoir, pas ${a.recue + a.abimee}.`, 409);
      }
      ligne.recue  = Number(ligne.recue) + a.recue;
      ligne.abimee = Number(ligne.abimee) + a.abimee;
      await conn.execute("UPDATE achat_items SET quantite_recue = ?, quantite_abimee = ? WHERE id = ?", [ligne.recue, ligne.abimee, a.id]);
      const variante = ligne.produit_id && a.recue > 0 ? await entrerEnStock(conn, ligne, a, achat.reference, adminId) : null;
      details.push(`${ligne.designation}${variante ? ` (${variante})` : ""} : ${a.recue} reçu${a.recue > 1 ? "s" : ""}${a.abimee ? `, ${a.abimee} abîmé${a.abimee > 1 ? "s" : ""}` : ""}`);
    }

    const manquants = lignes.filter(l => Number(l.recue) + Number(l.abimee) < Number(l.quantite));
    if (details.length === 0 && !(clore && manquants.length)) throw new CreanceError("Indiquez au moins une quantité reçue.");
    const termine = manquants.length === 0 || clore;
    if (termine) {
      await conn.execute("UPDATE achats SET statut = 'recu' WHERE id = ?", [achatId]);
      for (const l of manquants) details.push(`${l.designation} : ${Number(l.quantite) - Number(l.recue) - Number(l.abimee)} jamais arrivé(s)`);
    }
    return { reference: String(achat.reference), details, termine };
  });
}

async function entrerEnStock(conn: mysql.PoolConnection, ligne: mysql.RowDataPacket, a: Arrivage, reference: string, adminId: number): Promise<string | null> {
  const [variantes] = await conn.execute<mysql.RowDataPacket[]>("SELECT id, nom FROM product_variants WHERE produit_id = ?", [ligne.produit_id]);
  const variante = variantes.find(v => Number(v.id) === a.variant_id);
  if (variantes.length > 0 && !variante) throw new CreanceError(`Choisissez la variante reçue pour « ${ligne.designation} ».`);
  const table = variante ? "product_variants" : "produits", colonne = variante ? "stock" : "stock_magasin", id = variante?.id ?? ligne.produit_id;
  await conn.execute(`UPDATE ${table} SET ${colonne} = COALESCE(${colonne}, 0) + ? WHERE id = ?`, [a.recue, id]);
  const [[apres]] = await conn.execute<mysql.RowDataPacket[]>(`SELECT ${colonne} AS stock FROM ${table} WHERE id = ?`, [id]);
  if (!apres) return null; // product deleted since the purchase
  await conn.execute(
    `INSERT INTO stock_mouvements (produit_id, type, quantite, stock_apres, reference, note, user_id, requested_by, approved_by, approved_at, status)
     VALUES (?, 'entree', ?, ?, ?, ?, ?, ?, ?, NOW(), 'approved')`,
    [ligne.produit_id, a.recue, apres.stock, reference, `Réception d'achat${variante ? `, ${variante.nom}` : ""}`, adminId, adminId, adminId]);
  return variante?.nom ?? null;
}
