import type mysql from "mysql2/promise";
import { ensureBoutiqueStockPopulated, ensureOrderLifecycleCols, parseOrderItems } from "./admin-db";
import { CreanceError, inTransaction } from "./creances";
import { db } from "./db";
import type { Origine } from "./origines";

// Orders and the shop stock. An order takes its articles out of the stock as soon as it is
// made, and gives them back when it is cancelled: the website and the shop see one stock.
// orders.stock_boutique_deducted says whether the order holds its articles.

const QUANTITE_MAX = 9999;

let schemaReady: Promise<void> | null = null;
export function ensureCommandesSchema(): Promise<void> {
  schemaReady ??= (async () => {
    await ensureOrderLifecycleCols();
    await ensureBoutiqueStockPopulated();
    try {
      await db.execute("ALTER TABLE orders ADD COLUMN origine VARCHAR(20) NOT NULL DEFAULT 'site'");
    } catch (err) {
      if ((err as { code?: string }).code !== "ER_DUP_FIELDNAME") throw err;
    }
    // Orders paid in several times use this status, which the column refused
    const [[colonne]] = await db.query<mysql.RowDataPacket[]>(
      "SELECT COLUMN_TYPE AS type FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders' AND COLUMN_NAME = 'status'");
    if (String(colonne?.type).startsWith("enum(") && !String(colonne.type).includes("'plan_paiement'")) {
      await db.query("ALTER TABLE orders MODIFY COLUMN status ENUM('pending','confirmed','shipped','delivered','cancelled','plan_paiement') NOT NULL DEFAULT 'pending'");
    }
  })().catch(err => { schemaReady = null; throw err; });
  return schemaReady;
}

interface Unites { produit_id: number; variant_id: number | null; qty: number }
const key = (u: Unites) => `${u.produit_id}_${u.variant_id ?? 0}`;

/** Units held by a list of articles. Articles out of the catalogue and supplier products have no shop stock. */
async function compterUnites(conn: mysql.PoolConnection, items: unknown, strict: boolean): Promise<Map<string, Unites>> {
  const list = parseOrderItems(items) as Record<string, unknown>[];
  // Orders typed in the admin kept only the reference of the product
  const sansId = list.filter(i => !(Number(i.id ?? i.produit_id ?? i.product_id) > 0) && i.reference).map(i => String(i.reference));
  const [parReference] = sansId.length === 0 ? [[]] : await conn.query<mysql.RowDataPacket[]>("SELECT id, reference FROM produits WHERE reference IN (?)", [sansId]);
  const idDe = new Map(parReference.map(p => [String(p.reference), Number(p.id)]));

  const unites = new Map<string, Unites>();
  for (const item of list) {
    const qty = Number(item.qty ?? item.quantite ?? 1);
    if (strict && !(Number.isInteger(qty) && qty > 0 && qty <= QUANTITE_MAX)) throw new CreanceError("La quantité d'un article est invalide.");
    const produit_id = Number(item.id ?? item.produit_id ?? item.product_id) || idDe.get(String(item.reference)) || 0;
    if (!produit_id || !(qty > 0)) continue;
    const unite = { produit_id, variant_id: Number(item.variantId ?? item.variant_id) || null, qty };
    unites.set(key(unite), { ...unite, qty: qty + (unites.get(key(unite))?.qty ?? 0) });
  }
  if (unites.size === 0) return unites;
  const [externes] = await conn.query<mysql.RowDataPacket[]>(
    "SELECT id FROM produits WHERE entrepot_id IS NOT NULL AND id IN (?)", [[...unites.values()].map(u => u.produit_id)]);
  for (const { id } of externes) unites.delete(`${id}_0`);
  return unites;
}

/**
 * Moves the stock from what the order holds to what it must hold. Refused, with the name of
 * the article, when the shop has not enough. `motif`: "Annulation commande" is deducted from
 * the units sold (see assistant.ts).
 */
async function ajusterStock(conn: mysql.PoolConnection, reference: string, avant: unknown, apres: unknown, actorId: number | null): Promise<void> {
  const tenues   = await compterUnites(conn, avant, false);
  const voulues  = await compterUnites(conn, apres, true);
  const ecarts   = [...new Map([...tenues, ...voulues]).entries()]
    .map(([k, u]) => ({ ...u, qty: (voulues.get(k)?.qty ?? 0) - (tenues.get(k)?.qty ?? 0) }))
    .filter(e => e.qty !== 0)
    .sort((a, b) => a.produit_id - b.produit_id || (a.variant_id ?? 0) - (b.variant_id ?? 0));
  if (ecarts.length === 0) return;

  // Same order of locks as the sales (see readLignes): variants, then products
  const variantIds = ecarts.flatMap(e => e.variant_id ?? []).sort((a, b) => a - b);
  const produitIds = [...new Set(ecarts.map(e => e.produit_id))];
  const [variants] = variantIds.length === 0 ? [[]] : await conn.query<mysql.RowDataPacket[]>(
    "SELECT id, produit_id, nom, stock_boutique FROM product_variants WHERE id IN (?) ORDER BY id FOR UPDATE", [variantIds]);
  const [stocks] = await conn.query<mysql.RowDataPacket[]>(
    "SELECT produit_id, quantite FROM boutique_stock WHERE produit_id IN (?) ORDER BY produit_id FOR UPDATE", [produitIds]);
  const [produits] = await conn.query<mysql.RowDataPacket[]>("SELECT id, nom FROM produits WHERE id IN (?)", [produitIds]);
  const nomDe     = new Map(produits.map(p => [Number(p.id), String(p.nom)]));
  const variantDe = new Map(variants.map(v => [Number(v.id), v]));
  const stockDe   = new Map(stocks.map(s => [Number(s.produit_id), Number(s.quantite)]));

  for (const e of ecarts) {
    const variant = e.variant_id ? variantDe.get(e.variant_id) : undefined;
    const existe  = nomDe.has(e.produit_id) && (!e.variant_id || Number(variant?.produit_id) === e.produit_id);
    if (!existe) {
      if (e.qty < 0) continue; // product deleted since: nothing to give back to
      throw new CreanceError("Un article de cette commande n'existe plus. Retirez-le puis réessayez.", 409);
    }
    if (e.qty > 0) {
      const dispo = Math.max(0, variant ? Number(variant.stock_boutique) : stockDe.get(e.produit_id) ?? 0);
      if (dispo < e.qty) {
        const nom = variant ? `${nomDe.get(e.produit_id)} — ${variant.nom}` : nomDe.get(e.produit_id);
        throw new CreanceError(dispo === 0 ? `« ${nom} » n'est plus en stock.` : `Stock insuffisant pour « ${nom} » : ${dispo} disponible${dispo > 1 ? "s" : ""}, il en manque ${e.qty - dispo}.`, 409);
      }
    }
    if (e.variant_id) {
      await conn.execute("UPDATE product_variants SET stock_boutique = stock_boutique - ? WHERE id = ?", [e.qty, e.variant_id]);
    } else {
      await conn.execute("UPDATE boutique_stock SET quantite = quantite - ?, updated_at = NOW() WHERE produit_id = ?", [e.qty, e.produit_id]);
      await conn.execute("UPDATE produits p JOIN boutique_stock bs ON bs.produit_id = p.id SET p.stock_boutique = bs.quantite WHERE p.id = ?", [e.produit_id]);
    }
    await conn.execute(
      "INSERT INTO boutique_mouvements (produit_id, type, quantite, motif, ref_commande, admin_id) VALUES (?, ?, ?, ?, ?, ?)",
      [e.produit_id, e.qty > 0 ? "sortie" : "entree", Math.abs(e.qty), e.qty > 0 ? "Commande" : "Annulation commande", reference, actorId]);
  }
}

async function verrouiller(conn: mysql.PoolConnection, id: number): Promise<mysql.RowDataPacket> {
  const [[order]] = await conn.execute<mysql.RowDataPacket[]>("SELECT id, reference, items, status, stock_boutique_deducted FROM orders WHERE id = ? FOR UPDATE", [id]);
  if (!order) throw new CreanceError("Commande introuvable.", 404);
  return order;
}
const tient = (order: mysql.RowDataPacket) => Number(order.stock_boutique_deducted) === 1;

async function reserver(conn: mysql.PoolConnection, order: mysql.RowDataPacket, actorId: number | null): Promise<void> {
  if (tient(order)) return;
  await ajusterStock(conn, order.reference, [], order.items, actorId);
  await conn.execute("UPDATE orders SET stock_boutique_deducted = 1 WHERE id = ?", [order.id]);
}

/** Gives the articles back to the shop, when the order holds them. */
export async function rendreArticles(conn: mysql.PoolConnection, order: mysql.RowDataPacket, actorId: number | null): Promise<void> {
  if (!tient(order)) return;
  await ajusterStock(conn, order.reference, order.items, [], actorId);
  await conn.execute("UPDATE orders SET stock_boutique_deducted = 0 WHERE id = ?", [order.id]);
}

export interface CommandeDemandee {
  nom: string; telephone: string; adresse: string; zone_livraison: string;
  delivery_fee: number; note: string; subtotal: number; total: number;
  items:   Record<string, unknown>[];
  origine: Origine;
}

/** Saves the order and takes its articles, or neither. */
export async function creerCommande(data: CommandeDemandee, actorId: number | null = null): Promise<{ id: number; reference: string }> {
  await ensureCommandesSchema();
  return inTransaction(async conn => {
    const reference = `CMD-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}`;
    const [result]  = await conn.execute<mysql.ResultSetHeader>(
      `INSERT INTO orders (reference, nom, telephone, adresse, zone_livraison, delivery_fee, note, items, subtotal, total, origine, status, stock_boutique_deducted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 1)`,
      [reference, data.nom, data.telephone, data.adresse, data.zone_livraison, data.delivery_fee, data.note, JSON.stringify(data.items), data.subtotal, data.total, data.origine]);
    await ajusterStock(conn, reference, [], data.items, actorId);
    return { id: result.insertId, reference };
  });
}

/** Before a delivery is settled: orders made before the reservation take their articles now, or the delivery is refused. */
export async function reserverCommande(id: number, actorId: number | null = null): Promise<void> {
  await ensureCommandesSchema();
  await inTransaction(async conn => {
    const order = await verrouiller(conn, id);
    if (order.status !== "delivered") await reserver(conn, order, actorId);
  });
}

/** Cancelling gives the articles back; an order taken up again needs them again. */
export async function changerStatut(id: number, status: string, actorId: number | null = null): Promise<void> {
  await ensureCommandesSchema();
  await inTransaction(async conn => {
    const order = await verrouiller(conn, id);
    if (status === "cancelled") await rendreArticles(conn, order, actorId);
    else if (order.status === "cancelled") await reserver(conn, order, actorId);
    await conn.execute(`UPDATE orders SET status = ?${status === "delivered" ? ", delivered_at = NOW()" : ""} WHERE id = ?`, [status, id]);
  });
}

/** New articles of an order: only the difference moves the stock. */
export async function changerArticles(id: number, items: Record<string, unknown>[], actorId: number | null = null): Promise<void> {
  await ensureCommandesSchema();
  await inTransaction(async conn => {
    const order = await verrouiller(conn, id);
    if (tient(order)) await ajusterStock(conn, order.reference, order.items, items, actorId);
    await conn.execute("UPDATE orders SET items = ? WHERE id = ?", [JSON.stringify(items), id]);
  });
}

/** Asked before the customer pays: says which article is missing, null when all are there. */
export async function articleManquant(items: Record<string, unknown>[]): Promise<string | null> {
  await ensureCommandesSchema();
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await ajusterStock(conn, "", [], items, null);
    return null;
  } catch (err) {
    if (err instanceof CreanceError) return err.message;
    throw err;
  } finally {
    await conn.rollback(); // only a check
    conn.release();
  }
}
