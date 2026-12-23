import type mysql from "mysql2/promise";
import { db } from "./db";
import {
  createFinanceEntry, invalidateVentesStats, orderPaymentModeToFinanceMode, parseOrderItems,
} from "./admin-db";
import type { FinanceEntry, LivraisonAdmin } from "./admin-db";
import { CreanceError, PAYE_SQL, ensureCreancesSchema, inTransaction, keepOlderDeposit } from "./creances";

// Sale reversal and delivery settlement. Status, stock and cash register always
// change in one transaction: either everything is saved, or nothing.

type Actor = { id: number | null; nom: string };

interface VenteItem {
  produit_id?: number;
  variant_id?: number;
  nom?:        string;
  qty?:        number;
}

interface CashEntry { id: number; mode: string; montant: number }

export interface AnnulationPreview {
  stock:  { nom: string; qty: number }[];
  caisse: number; // amount taken out of the cash register
}

// ─── Schema ───────────────────────────────────────────────────────────────────

let schemaReady: Promise<void> | null = null;

export function ensureVentesSchema(): Promise<void> {
  schemaReady ??= createSchema().catch(err => { schemaReady = null; throw err; });
  return schemaReady;
}

async function createSchema(): Promise<void> {
  // Also adds finance_entries.facture_id (see financeEntrieCols)
  await ensureCreancesSchema();
  for (const column of ["annulee_le DATETIME NULL", "annulee_par VARCHAR(150) NULL"]) {
    try {
      await db.execute(`ALTER TABLE factures ADD COLUMN ${column}`);
    } catch (err) {
      if ((err as { code?: string }).code !== "ER_DUP_FIELDNAME") throw err;
    }
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const today = () => new Date().toISOString().slice(0, 10);

function parseItems(raw: unknown): VenteItem[] {
  const items = typeof raw === "string" ? JSON.parse(raw) : raw;
  return Array.isArray(items) ? items : [];
}

async function readVente(conn: mysql.PoolConnection, id: number, lock: boolean): Promise<mysql.RowDataPacket> {
  // Lock the row first, so that the paid amount read next includes any concurrent payment.
  if (lock) await conn.execute("SELECT id FROM factures WHERE id = ? FOR UPDATE", [id]);
  const [rows] = await conn.execute<mysql.RowDataPacket[]>(
    `SELECT f.id, f.reference, f.client_nom, f.items, f.sous_total, f.total, f.statut, f.statut_paiement, f.montant_acompte,
            f.mode_paiement, f.source, f.order_id, f.annulee_le, f.created_at,
            CASE WHEN f.statut_paiement IN ('paye', 'paye_total') THEN f.total ELSE ${PAYE_SQL} END AS paye,
            (SELECT COUNT(*) FROM facture_paiements x WHERE x.facture_id = f.id) AS nb_paiements
     FROM factures f WHERE f.id = ? ${lock ? "FOR UPDATE" : ""}`, [id]
  );
  if (!rows[0]) throw new CreanceError("Vente introuvable.", 404);
  return rows[0];
}

function refuseSiteOrder(vente: mysql.RowDataPacket): void {
  if (vente.source === "site_order") {
    throw new CreanceError("Cette vente vient d'une commande du site : gérez-la depuis Commandes.", 409);
  }
}

/**
 * Cash entries of a sale. Entries created before finance_entries.facture_id only carry the
 * sale in their description: match the exact number, so that #12 never catches #120.
 */
async function listCashEntries(conn: mysql.PoolConnection, vente: mysql.RowDataPacket): Promise<CashEntry[]> {
  const reference = String(vente.reference);
  const [rows] = await conn.execute<mysql.RowDataPacket[]>(
    `SELECT id, facture_id, montant, mode_paiement, description
     FROM finance_entries
     WHERE facture_id = ?
        OR (facture_id IS NULL AND type = 'vente'
            AND (INSTR(description, CONVERT(? USING utf8mb4)) > 0 OR INSTR(description, CONVERT(? USING utf8mb4)) > 0))`,
    [vente.id, reference, `facture #${vente.id}`]
  );
  const escaped = reference.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const exact   = new RegExp(`(^|[^A-Za-z0-9-])${escaped}($|[^A-Za-z0-9-])|facture #${Number(vente.id)}(?!\\d)`);
  return rows
    .filter(r => r.facture_id !== null || exact.test(String(r.description)))
    .map(r => ({ id: Number(r.id), mode: (r.mode_paiement as string | null) ?? "especes", montant: Number(r.montant) }));
}

const sumCash = (entries: CashEntry[]) => entries.reduce((sum, e) => sum + e.montant, 0);

/** Items whose stock was taken when the sale was made. External products have no shop stock. */
async function listStockItems(conn: mysql.PoolConnection, vente: mysql.RowDataPacket) {
  const items = parseItems(vente.items).filter(i => i.produit_id && Number(i.qty) > 0);
  if (items.length === 0) return [];
  const [rows] = await conn.query<mysql.RowDataPacket[]>(
    "SELECT id FROM produits WHERE entrepot_id IS NOT NULL AND id IN (?)", [items.map(i => i.produit_id)]
  );
  const external = new Set(rows.map(r => Number(r.id)));
  return items
    .filter(i => i.variant_id || !external.has(Number(i.produit_id)))
    .map(i => ({
      produit_id: Number(i.produit_id),
      variant_id: i.variant_id ? Number(i.variant_id) : null,
      nom:        i.nom ?? "Produit",
      qty:        Number(i.qty),
    }));
}

async function restoreStock(conn: mysql.PoolConnection, vente: mysql.RowDataPacket, actor: Actor): Promise<void> {
  for (const item of await listStockItems(conn, vente)) {
    if (item.variant_id) {
      await conn.execute(
        "UPDATE product_variants SET stock_boutique = stock_boutique + ? WHERE id = ?", [item.qty, item.variant_id]
      );
    } else {
      await conn.execute(
        "UPDATE boutique_stock SET quantite = quantite + ?, updated_at = NOW() WHERE produit_id = ?",
        [item.qty, item.produit_id]
      );
      await conn.execute(
        `UPDATE produits p JOIN boutique_stock bs ON bs.produit_id = p.id
         SET p.stock_boutique = bs.quantite WHERE p.id = ?`, [item.produit_id]
      );
    }
    await conn.execute(
      `INSERT INTO boutique_mouvements (produit_id, type, quantite, motif, ref_commande, admin_id)
       VALUES (?, 'entree', ?, 'Annulation vente', ?, ?)`,
      [item.produit_id, item.qty, vente.reference, actor.id]
    );
  }
}

// ─── Cancel / delete ──────────────────────────────────────────────────────────

/** What cancelling a sale will do, shown to the seller before confirming. */
export async function previewAnnulation(id: number): Promise<AnnulationPreview> {
  await ensureVentesSchema();
  const conn = await db.getConnection();
  try {
    const vente = await readVente(conn, id, false);
    refuseSiteOrder(vente);
    const stock = await listStockItems(conn, vente);
    return {
      stock:  stock.map(({ nom, qty }) => ({ nom, qty })),
      caisse: sumCash(await listCashEntries(conn, vente)),
    };
  } finally {
    conn.release();
  }
}

/**
 * Cancels a sale for good: stock goes back, and what the sale brought in is refunded with
 * entries dated today, so that the totals of past days never change.
 */
export async function annulerVente(id: number, actor: Actor): Promise<void> {
  await ensureVentesSchema();
  await inTransaction(async conn => {
    const vente = await readVente(conn, id, true);
    refuseSiteOrder(vente);
    if (vente.statut === "annule") throw new CreanceError("Cette vente est déjà annulée.", 409);

    await restoreStock(conn, vente, actor);

    const byMode = new Map<string, number>();
    for (const e of await listCashEntries(conn, vente)) byMode.set(e.mode, (byMode.get(e.mode) ?? 0) + e.montant);
    for (const [mode, montant] of byMode) {
      if (montant <= 0) continue;
      await createFinanceEntry({
        type:          "vente",
        mode_paiement: mode,
        categorie:     "Annulation vente",
        description:   `Annulation ${vente.reference} – ${vente.client_nom}`,
        montant:       -montant,
        date_entree:   today(),
        admin_id:      actor.id ?? undefined,
        admin_nom:     actor.nom,
        facture_id:    id,
      }, conn);
    }

    await conn.execute(
      "UPDATE livraisons_ventes SET statut = 'echoue', note = 'Vente annulée' WHERE facture_id = ? AND statut <> 'livre'", [id]
    );
    await conn.execute(
      "UPDATE factures SET statut = 'annule', annulee_le = NOW(), annulee_par = ? WHERE id = ?", [actor.nom, id]
    );
  });
  invalidateVentesStats();
}

/** Removes a sale and every trace of it. Stock goes back unless the cancellation already did it. */
export async function supprimerVente(id: number, actor: Actor): Promise<void> {
  await ensureVentesSchema();
  await inTransaction(async conn => {
    const vente = await readVente(conn, id, true);
    refuseSiteOrder(vente);
    if (!vente.annulee_le) await restoreStock(conn, vente, actor);

    const entries = await listCashEntries(conn, vente);
    if (entries.length > 0) {
      await conn.query("DELETE FROM finance_entries WHERE id IN (?)", [entries.map(e => e.id)]);
    }
    await conn.execute("DELETE FROM facture_paiements WHERE facture_id = ?", [id]);
    await conn.execute("DELETE FROM livraisons_ventes WHERE facture_id = ?", [id]);
    await conn.execute("DELETE FROM factures WHERE id = ?", [id]);
  });
  invalidateVentesStats();
}

// ─── Deliveries ───────────────────────────────────────────────────────────────

/**
 * Updates a delivery. When it becomes delivered, the cash register receives what the client
 * paid minus what is already recorded, so a payment is never missed nor counted twice.
 * `collectRest`: the driver collected the balance, the sale becomes fully paid.
 */
export async function updateLivraison(
  id: number,
  data: { statut?: LivraisonAdmin["statut"]; livreur_id?: number | null; note?: string },
  actor: Actor,
  collectRest = false
): Promise<void> {
  await ensureVentesSchema();
  await inTransaction(async conn => {
    const [[link]] = await conn.execute<mysql.RowDataPacket[]>(
      "SELECT facture_id, order_id FROM livraisons_ventes WHERE id = ?", [id]
    );
    if (!link) throw new CreanceError("Livraison introuvable.", 404);

    // Same lock order as annulerVente: sale first, then delivery.
    const vente = link.facture_id ? await readVente(conn, Number(link.facture_id), true) : null;
    const [[before]] = await conn.execute<mysql.RowDataPacket[]>(
      "SELECT statut FROM livraisons_ventes WHERE id = ? FOR UPDATE", [id]
    );
    const delivered = data.statut === "livre" && before.statut !== "livre";
    if (delivered && vente?.statut === "annule") {
      throw new CreanceError("Cette vente a été annulée : elle ne peut pas être livrée.", 409);
    }

    const sets: string[] = [];
    const values: (string | number | null)[] = [];
    if (data.statut     !== undefined) { sets.push("statut = ?");     values.push(data.statut); }
    if (data.livreur_id !== undefined) { sets.push("livreur_id = ?"); values.push(data.livreur_id); }
    if (data.note       !== undefined) { sets.push("note = ?");       values.push(data.note); }
    if (delivered) sets.push("livree_le = NOW()");
    if (sets.length > 0) {
      await conn.execute(`UPDATE livraisons_ventes SET ${sets.join(", ")} WHERE id = ?`, [...values, id]);
    }

    // Website orders are settled by settleOrder
    if (delivered && vente && !link.order_id && vente.source !== "site_order") {
      await settleDelivery(conn, vente, actor, collectRest);
    }
  });
  invalidateVentesStats();
}

async function settleDelivery(
  conn: mysql.PoolConnection, vente: mysql.RowDataPacket, actor: Actor, collectRest: boolean
): Promise<void> {
  const mode  = (vente.mode_paiement as FinanceEntry["mode_paiement"]) ?? "especes";
  const total = Number(vente.total);
  let   paye  = Number(vente.paye);

  if (collectRest) {
    if (paye < total) {
      await keepOlderDeposit(conn, vente);
      // No admin_id: driver ids come from another table and could match an unrelated admin.
      await conn.execute(
        "INSERT INTO facture_paiements (facture_id, montant, mode_paiement) VALUES (?,?,?)",
        [vente.id, total - paye, mode]
      );
      paye = total;
    }
    await conn.execute(
      "UPDATE factures SET statut = 'paye', statut_paiement = 'paye_total', montant_acompte = NULL WHERE id = ?", [vente.id]
    );
  }

  const montant = paye - sumCash(await listCashEntries(conn, vente));
  if (montant <= 0) return;
  await createFinanceEntry({
    type:          "vente",
    mode_paiement: mode,
    categorie:     "Vente boutique",
    description:   `Vente ${vente.reference} – ${vente.client_nom} (livraison)`,
    montant,
    date_entree:   today(),
    admin_nom:     actor.nom,
    facture_id:    Number(vente.id),
  }, conn);
}

// ─── Website orders ───────────────────────────────────────────────────────────
// The delivery fee goes to the driver, not to the shop: it is never part of the amount due.
// Lock order: order first, then sale.

async function lockOrder(conn: mysql.PoolConnection, id: number): Promise<mysql.RowDataPacket | undefined> {
  const [rows] = await conn.execute<mysql.RowDataPacket[]>(
    `SELECT id, reference, items, subtotal, coupon_remise, payment_mode, status, finance_entry_id, vente_facture_id
     FROM orders WHERE id = ? FOR UPDATE`, [id]
  );
  return rows[0];
}

/** Purchase cost of the external products of an order: the cash register only keeps the margin. */
async function getExternalCost(conn: mysql.PoolConnection, order: mysql.RowDataPacket): Promise<number> {
  const items = parseOrderItems(order.items).filter(i => i.reference);
  if (items.length === 0) return 0;
  const [rows] = await conn.query<mysql.RowDataPacket[]>(
    `SELECT reference, prix_entrepot FROM produits
     WHERE reference IN (?) AND entrepot_id IS NOT NULL AND prix_entrepot IS NOT NULL`,
    [items.map(i => String(i.reference))]
  );
  const costs = new Map(rows.map(r => [String(r.reference), Number(r.prix_entrepot)]));
  return items.reduce((sum, i) => sum + (costs.get(String(i.reference)) ?? 0) * Number(i.qty ?? i.quantite ?? 1), 0);
}

/**
 * Settles a delivered order: the sale becomes paid, and the cash register receives only what
 * earlier payments did not already bring in. Safe to call again after a failure.
 */
export async function settleOrder(orderId: number, actor: { id?: number; nom: string }): Promise<void> {
  await ensureVentesSchema();
  await inTransaction(async conn => {
    const order = await lockOrder(conn, orderId);
    if (!order) throw new CreanceError("Commande introuvable.", 404);
    const vente = order.vente_facture_id ? await readVente(conn, Number(order.vente_facture_id), true) : null;

    if (!order.finance_entry_id) {
      const cost    = await getExternalCost(conn, order);
      const due     = Number(order.subtotal ?? 0) - Number(order.coupon_remise ?? 0) - cost;
      const montant = due - (vente ? sumCash(await listCashEntries(conn, vente)) : 0);
      if (montant > 0) {
        const entryId = await createFinanceEntry({
          type:          "vente",
          montant,
          mode_paiement: orderPaymentModeToFinanceMode(order.payment_mode as string | null) ?? "especes",
          description:   `Commande site livrée — ${order.reference}${cost > 0 ? ` (marge nette, coût entrepôt ${cost} FCFA déduit)` : ""}`,
          date_entree:   today(),
          admin_id:      actor.id,
          admin_nom:     actor.nom,
          facture_id:    vente ? Number(vente.id) : undefined,
        }, conn);
        await conn.execute("UPDATE orders SET finance_entry_id = ? WHERE id = ?", [entryId, orderId]);
      }
    }
    if (vente) {
      await conn.execute(
        "UPDATE factures SET statut_paiement = 'paye_total', statut = 'paye' WHERE id = ? AND statut <> 'annule'", [vente.id]
      );
    }
  });
  invalidateVentesStats();
}

/** Records a payment received before the delivery of a website order. */
export async function encaisserCommande(
  factureId: number, data: { montant: number; mode: string; resteAttendu: number }, actor: Actor
): Promise<void> {
  await ensureVentesSchema();
  await inTransaction(async conn => {
    const [[link]] = await conn.execute<mysql.RowDataPacket[]>("SELECT order_id FROM factures WHERE id = ?", [factureId]);
    const order = link?.order_id ? await lockOrder(conn, Number(link.order_id)) : undefined;
    const vente = await readVente(conn, factureId, true);
    if (vente.statut === "annule") throw new CreanceError("Cette vente est annulée.", 409);
    if (order?.finance_entry_id || ["paye", "paye_total"].includes(String(vente.statut_paiement))) {
      throw new CreanceError("Cette commande est déjà payée.", 409);
    }

    const base  = Number(vente.sous_total) > 0 ? Number(vente.sous_total) : Number(vente.total);
    const paye  = Number(vente.paye);
    const reste = Math.max(0, base - Number(order?.coupon_remise ?? 0) - paye);
    if (Math.abs(reste - data.resteAttendu) > 0.01) {
      throw new CreanceError("Le solde de cette commande vient de changer. Vérifiez le nouveau montant.", 409);
    }
    if (data.montant > reste) throw new CreanceError("Montant supérieur au reste à payer.");

    await keepOlderDeposit(conn, vente);
    await conn.execute(
      "INSERT INTO facture_paiements (facture_id, montant, mode_paiement, admin_id) VALUES (?,?,?,?)",
      [factureId, data.montant, data.mode, actor.id]
    );
    // 'paye' = paid but not delivered yet, as for Mobile Money; delivery sets 'paye_total'
    const solde = data.montant >= reste;
    await conn.execute(
      "UPDATE factures SET statut_paiement = ?, montant_acompte = ?, mode_paiement = ? WHERE id = ?",
      [solde ? "paye" : "acompte", solde ? null : paye + data.montant, data.mode, factureId]
    );
    await createFinanceEntry({
      type:          "vente",
      mode_paiement: data.mode,
      categorie:     "Vente boutique",
      description:   `Paiement ${vente.reference} – ${vente.client_nom}`,
      montant:       data.montant,
      date_entree:   today(),
      admin_id:      actor.id ?? undefined,
      admin_nom:     actor.nom,
      facture_id:    factureId,
    }, conn);
  });
  invalidateVentesStats();
}

/** Removes an order with its sale, its delivery and all its cash entries, early payments included. */
export async function supprimerCommande(id: number): Promise<void> {
  await ensureVentesSchema();
  await inTransaction(async conn => {
    const order = await lockOrder(conn, id);
    if (!order) return;
    const [ventes] = await conn.execute<mysql.RowDataPacket[]>(
      "SELECT id FROM factures WHERE order_id = ? OR id = ?", [id, order.vente_facture_id ?? 0]
    );
    for (const { id: venteId } of ventes) {
      const entries = await listCashEntries(conn, await readVente(conn, Number(venteId), true));
      if (entries.length > 0) {
        await conn.query("DELETE FROM finance_entries WHERE id IN (?)", [entries.map(e => e.id)]);
      }
      await conn.execute("DELETE FROM facture_paiements WHERE facture_id = ?", [venteId]);
      await conn.execute("DELETE FROM factures WHERE id = ?", [venteId]);
    }
    await conn.execute(
      "DELETE FROM finance_entries WHERE id = ? OR INSTR(description, CONVERT(? USING utf8mb4)) > 0",
      [order.finance_entry_id ?? 0, order.reference]
    );
    await conn.execute("DELETE FROM livraisons_ventes WHERE order_id = ?", [id]);
    await conn.execute("DELETE FROM order_events WHERE order_id = ?", [id]);
    await conn.execute("DELETE FROM orders WHERE id = ?", [id]);
  });
  invalidateVentesStats();
}
