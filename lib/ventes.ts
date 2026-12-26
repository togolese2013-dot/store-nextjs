import type mysql from "mysql2/promise";
import { db } from "./db";
import {
  createFinanceEntry, invalidateVentesStats, orderPaymentModeToFinanceMode, parseOrderItems,
} from "./admin-db";
import type { FinanceEntry, LivraisonAdmin } from "./admin-db";
import { caisseOf } from "./caisse-acces";
import { ensureCaissesSchema } from "./caisses";
import { getAttendu } from "./clotures";
import { rendreArticles } from "./commandes";
import { rendreCoupon } from "./coupons";
import { CreanceError, PAYE_SQL, ensureCreancesSchema, inTransaction, keepOlderDeposit } from "./creances";

// Sale reversal and delivery settlement. Status, stock and cash register always
// change in one transaction: either everything is saved, or nothing.

/** Team members and administrators live in two tables, so the same id may exist in both. */
export type Compte = "admin" | "staff";
export type Actor  = { id: number | null; nom: string; compte?: Compte };

interface VenteItem {
  produit_id?: number;
  variant_id?: number;
  nom?:        string;
  qty?:        number;
}

interface CashEntry { id: number; mode: string; montant: number; caisse: number | null }

/** Money that leaves one till, for one way of paying. `caisse` null: main till */
interface Retrait { caisse: number | null; mode: string; montant: number }

export interface AnnulationPreview {
  stock:  { nom: string; qty: number }[];
  caisse: number; // amount taken out of the cash register
  /** Where it comes from. `caisse` is the name of the till for cash, null for the shared accounts */
  retraits: { caisse: string | null; mode: string; montant: number }[];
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
  for (const change of [
    "factures ADD COLUMN annulee_le DATETIME NULL",
    "factures ADD COLUMN annulee_par VARCHAR(150) NULL",
    // Key made by the browser: a sale sent twice is saved once
    "factures ADD COLUMN cle_unique VARCHAR(64) NULL",
    "factures ADD UNIQUE INDEX uq_fac_cle (cle_unique)",
    // Sale that a return (source = 'retour') gives back
    "factures ADD COLUMN retour_de INT NULL",
    "factures ADD INDEX idx_fac_retour (retour_de)",
    "factures ADD COLUMN vendeur_compte VARCHAR(10) NULL",
    // Coupon of a shop sale. Its amount is included in factures.remise
    "factures ADD COLUMN coupon_code VARCHAR(50) NULL",
    "factures ADD COLUMN coupon_montant DECIMAL(15,2) NULL",
    // Loyalty points of a shop sale. Their amount is included in factures.remise
    "factures ADD COLUMN points_utilises INT NULL",
    "factures ADD COLUMN points_montant DECIMAL(15,2) NULL",
    // Sale made offline: when it was really made. created_at is when it was sent, and what the cash register follows
    "factures ADD COLUMN vendu_le DATETIME NULL",
    "devis ADD COLUMN facture_id INT NULL",
  ]) {
    try {
      await db.execute(`ALTER TABLE ${change}`);
    } catch (err) {
      if (!["ER_DUP_FIELDNAME", "ER_DUP_KEYNAME"].includes((err as { code?: string }).code ?? "")) throw err;
    }
  }
  await db.execute(`
    CREATE TABLE IF NOT EXISTS vente_remises (
      id             INT AUTO_INCREMENT PRIMARY KEY,
      vendeur_id     INT           NULL,
      vendeur_compte VARCHAR(10)   NULL,
      vendeur_nom    VARCHAR(150)  NOT NULL,
      client_nom     VARCHAR(255)  NOT NULL,
      sous_total     DECIMAL(15,2) NOT NULL,
      remise         DECIMAL(15,2) NOT NULL,
      motif          VARCHAR(500)  NOT NULL,
      statut         ENUM('en_attente','acceptee','refusee','utilisee') NOT NULL DEFAULT 'en_attente',
      decide_par     VARCHAR(150)  NULL,
      decide_le      DATETIME      NULL,
      facture_id     INT           NULL,
      created_at     TIMESTAMP     DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_vr_statut (statut, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS ventes_attente (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      vendeur_nom VARCHAR(150)  NOT NULL,
      client_nom  VARCHAR(255)  NOT NULL,
      articles    INT           NOT NULL,
      total       DECIMAL(15,2) NOT NULL,
      contenu     JSON          NOT NULL,
      created_at  TIMESTAMP     DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS vendeur_objectifs (
      vendeur_id INT           NOT NULL,
      compte     VARCHAR(10)   NOT NULL,
      mois       DATE          NOT NULL,
      objectif   DECIMAL(15,2) NOT NULL DEFAULT 0,
      taux       DECIMAL(5,2)  NOT NULL DEFAULT 0,
      PRIMARY KEY (vendeur_id, compte, mois)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const today = () => new Date().toISOString().slice(0, 10);

function parseItems(raw: unknown): VenteItem[] {
  const items = typeof raw === "string" ? JSON.parse(raw) : raw;
  return Array.isArray(items) ? items : [];
}

export async function readVente(conn: mysql.PoolConnection, id: number, lock: boolean): Promise<mysql.RowDataPacket> {
  // Lock the row first, so that the paid amount read next includes any concurrent payment.
  if (lock) await conn.execute("SELECT id FROM factures WHERE id = ? FOR UPDATE", [id]);
  const [rows] = await conn.execute<mysql.RowDataPacket[]>(
    `SELECT f.id, f.reference, f.client_nom, f.items, f.sous_total, f.total, f.statut, f.statut_paiement, f.montant_acompte,
            f.mode_paiement, f.source, f.order_id, f.annulee_le, f.created_at,
            f.client_tel, f.admin_id, f.vendeur_compte, f.avec_livraison, f.coupon_code, f.points_utilises,
            CASE WHEN f.statut_paiement IN ('paye', 'paye_total') THEN f.total ELSE ${PAYE_SQL} END AS paye,
            (SELECT COUNT(*) FROM facture_paiements x WHERE x.facture_id = f.id) AS nb_paiements
     FROM factures f WHERE f.id = ? ${lock ? "FOR UPDATE" : ""}`, [id]
  );
  if (!rows[0]) throw new CreanceError("Vente introuvable.", 404);
  return rows[0];
}

export function refuseSiteOrder(vente: mysql.RowDataPacket): void {
  if (vente.source === "retour") throw new CreanceError("Un retour enregistré ne peut plus être modifié.", 409);
  if (vente.source === "site_order") {
    throw new CreanceError("Cette vente vient d'une commande du site : gérez-la depuis Commandes.", 409);
  }
}

/**
 * Cash entries of a sale. Entries created before finance_entries.facture_id only carry the
 * sale in their description: match the exact number, so that #12 never catches #120.
 */
export async function listCashEntries(conn: mysql.PoolConnection, vente: mysql.RowDataPacket): Promise<CashEntry[]> {
  const reference = String(vente.reference);
  const [rows] = await conn.execute<mysql.RowDataPacket[]>(
    `SELECT id, facture_id, montant, mode_paiement, description, caisse_id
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
    .map(r => ({
      id: Number(r.id), mode: (r.mode_paiement as string | null) ?? "especes", montant: Number(r.montant),
      caisse: r.caisse_id === null ? null : Number(r.caisse_id),
    }));
}

/** The stock and the money of the returned part are already settled. */
async function refuseIfReturned(conn: mysql.PoolConnection, id: number): Promise<void> {
  const [rows] = await conn.execute<mysql.RowDataPacket[]>("SELECT id FROM factures WHERE retour_de = ? LIMIT 1", [id]);
  if (rows.length > 0) {
    throw new CreanceError("Cette vente a déjà un retour. Faites un autre retour pour les articles qui restent.", 409);
  }
}

export const sumCash = (entries: CashEntry[]) => entries.reduce((sum, e) => sum + e.montant, 0);

type VenteStock = mysql.RowDataPacket | { items: unknown; reference: string };

/** Items whose stock was taken when the sale was made. External products have no shop stock. */
async function listStockItems(conn: mysql.PoolConnection, vente: VenteStock) {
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

/** `motif`: "Annulation vente" and "Retour client" are deducted from the units sold (see assistant.ts). */
export async function restoreStock(
  conn: mysql.PoolConnection, vente: VenteStock, actor: Actor, motif = "Annulation vente"
): Promise<void> {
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
       VALUES (?, 'entree', ?, ?, ?, ?)`,
      [item.produit_id, item.qty, motif, vente.reference, actor.id]
    );
  }
}

// ─── Cancel / delete ──────────────────────────────────────────────────────────

/**
 * What a cancellation takes out of each till: the money leaves the till that received it.
 * A seller may have handed the cash over since: their till gives what it still holds, and the
 * main till, which received the handover, gives the rest.
 */
async function listRetraits(conn: mysql.PoolConnection, vente: mysql.RowDataPacket): Promise<Retrait[]> {
  const add = (list: Retrait[], caisse: number | null, mode: string, montant: number) => {
    const same = list.find(r => r.caisse === caisse && r.mode === mode);
    if (same) same.montant += montant; else list.push({ caisse, mode, montant });
  };
  const recus: Retrait[] = [];
  for (const e of await listCashEntries(conn, vente)) add(recus, e.caisse, e.mode, e.montant);

  const retraits: Retrait[] = [];
  for (const { caisse, mode, montant } of recus) {
    if (montant <= 0) continue;
    if (caisse === null || mode !== "especes") { add(retraits, caisse, mode, montant); continue; }
    const { especes } = await getAttendu(caisse, conn);
    const [[attente]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT COALESCE(SUM(montant), 0) AS total FROM caisse_remises WHERE staff_id = ? AND statut = 'attente'", [caisse]
    );
    const part = Math.min(montant, Math.max(0, especes - Number(attente.total)));
    if (part > 0)           add(retraits, caisse, mode, part);
    if (montant - part > 0) add(retraits, null, mode, montant - part);
  }
  return retraits;
}

/** What cancelling a sale will do, shown to the seller before confirming. */
export async function previewAnnulation(id: number): Promise<AnnulationPreview> {
  await ensureVentesSchema();
  await ensureCaissesSchema();
  const conn = await db.getConnection();
  try {
    const vente = await readVente(conn, id, false);
    refuseSiteOrder(vente);
    await refuseIfReturned(conn, id);
    const stock    = await listStockItems(conn, vente);
    const retraits = await listRetraits(conn, vente);
    const [equipe] = await conn.query<mysql.RowDataPacket[]>("SELECT id, nom FROM utilisateurs");
    const nomDe = (caisse: number | null) => caisse === null
      ? "Caisse principale"
      : `Caisse de ${equipe.find(u => Number(u.id) === caisse)?.nom ?? "l'ancien vendeur"}`;
    return {
      stock:  stock.map(({ nom, qty }) => ({ nom, qty })),
      caisse: retraits.reduce((sum, r) => sum + r.montant, 0),
      retraits: retraits.map(r => ({ ...r, caisse: r.mode === "especes" ? nomDe(r.caisse) : null })),
    };
  } finally {
    conn.release();
  }
}

/**
 * Cancels a sale for good: stock goes back, and what the sale brought in is refunded with
 * entries dated today, so that the totals of past days never change. The money leaves the
 * till that received it, whoever cancels (see listRetraits).
 */
export async function annulerVente(id: number, actor: Actor): Promise<void> {
  await ensureVentesSchema();
  await ensureCaissesSchema();
  await inTransaction(async conn => {
    // First of all, before any read: no handover, transfer or other cancellation may change
    // the tills meanwhile (same lock as `transferer`)
    await conn.query("SELECT id FROM utilisateurs ORDER BY id FOR UPDATE");
    const vente = await readVente(conn, id, true);
    refuseSiteOrder(vente);
    if (vente.statut === "annule") throw new CreanceError("Cette vente est déjà annulée.", 409);
    await refuseIfReturned(conn, id);

    await restoreStock(conn, vente, actor);
    await rendreCoupon(conn, vente.coupon_code);

    for (const { caisse, mode, montant } of await listRetraits(conn, vente)) {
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
        caisse_id:     caisse,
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
    await refuseIfReturned(conn, id);
    if (!vente.annulee_le) {
      await restoreStock(conn, vente, actor);
      await rendreCoupon(conn, vente.coupon_code);
    }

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
  // "mixte": several modes were used at the sale; the driver collects the rest in cash
  const mode  = vente.mode_paiement === "mixte" ? "especes" : (vente.mode_paiement as FinanceEntry["mode_paiement"]) ?? "especes";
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

  const entries = await listCashEntries(conn, vente);
  // A debt cleared by a return is not money received
  const [[rendu]] = await conn.execute<mysql.RowDataPacket[]>(
    "SELECT COALESCE(SUM(montant), 0) AS total FROM facture_paiements WHERE facture_id = ? AND mode_paiement = 'retour'", [vente.id]
  );
  const montant = paye - Number(rendu.total) - sumCash(entries);
  if (montant <= 0) return;
  const parts = vente.mode_paiement === "mixte" ? await missingByMode(conn, Number(vente.id), entries) : [{ mode, montant }];
  for (const part of parts) {
    await createFinanceEntry({
      type:          "vente",
      mode_paiement: part.mode ?? "especes",
      categorie:     "Vente boutique",
      description:   `Vente ${vente.reference} – ${vente.client_nom} (livraison)`,
      montant:       part.montant,
      date_entree:   today(),
      admin_nom:     actor.nom,
      facture_id:    Number(vente.id),
    }, conn);
  }
}

/** Payments of a sale that the cash register has not received yet, mode by mode. */
async function missingByMode(conn: mysql.PoolConnection, id: number, entries: CashEntry[]): Promise<{ mode: string; montant: number }[]> {
  const [paiements] = await conn.execute<mysql.RowDataPacket[]>(
    "SELECT COALESCE(mode_paiement, 'especes') AS mode, SUM(montant) AS montant FROM facture_paiements WHERE facture_id = ? AND COALESCE(mode_paiement, '') <> 'retour' GROUP BY mode", [id]
  );
  return paiements
    .map(p => ({ mode: String(p.mode), montant: Number(p.montant) - sumCash(entries.filter(e => e.mode === p.mode)) }))
    .filter(p => p.montant > 0);
}

// ─── Website orders ───────────────────────────────────────────────────────────
// The delivery fee goes to the driver, not to the shop: it is never part of the amount due.
// Lock order: order first, then sale.

async function lockOrder(conn: mysql.PoolConnection, id: number): Promise<mysql.RowDataPacket | undefined> {
  const [rows] = await conn.execute<mysql.RowDataPacket[]>(
    `SELECT id, reference, items, subtotal, coupon_remise, payment_mode, status, stock_boutique_deducted, finance_entry_id, vente_facture_id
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
      "INSERT INTO facture_paiements (facture_id, montant, mode_paiement, admin_id, admin_nom) VALUES (?,?,?,?,?)",
      [factureId, data.montant, data.mode, actor.id, actor.nom]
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
      caisse_id:     caisseOf(actor),
    }, conn);
  });
  invalidateVentesStats();
}

/** Removes an order with its sale, its delivery and all its cash entries, early payments included. */
export async function supprimerCommande(id: number, actor: Actor): Promise<void> {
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
    // What was delivered has left the shop; the rest goes back on the shelves
    if (order.status !== "delivered") await rendreArticles(conn, order, actor.id);
    await conn.execute("DELETE FROM livraisons_ventes WHERE order_id = ?", [id]);
    await conn.execute("DELETE FROM order_events WHERE order_id = ?", [id]);
    await conn.execute("DELETE FROM orders WHERE id = ?", [id]);
  });
  invalidateVentesStats();
}
