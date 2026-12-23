import { db } from "./db";
import type mysql from "mysql2/promise";

// Each ensure* function runs at most once per process — eliminates per-request DDL overhead
const _ensurePromises = new Map<string, Promise<void>>();
function runOnce(key: string, fn: () => Promise<void>): Promise<void> {
  if (!_ensurePromises.has(key)) _ensurePromises.set(key, fn());
  return _ensurePromises.get(key)!;
}

// ─── Stock Operations ─────────────────────────────────────────────────────────

export interface ProduitStock {
  produit_id:     number;
  nom:            string;
  reference:      string;
  stock:          number; // stock magasin (per-variant when variant_id set)
  variants_count: number;
  variant_id?:    number;
  variant_nom?:   string;
}

export async function getProduitsWithStock(): Promise<ProduitStock[]> {
  // Check if product_variants table exists before using it in queries
  let hasVariantsTable = false;
  try {
    await db.execute("SELECT 1 FROM product_variants LIMIT 0");
    hasVariantsTable = true;
  } catch { /* table not created yet */ }

  if (!hasVariantsTable) {
    const [rows] = await db.query<mysql.RowDataPacket[]>(
      `SELECT p.id AS produit_id, p.nom, p.reference,
              COALESCE(p.stock_magasin, 0) AS stock,
              0 AS variants_count, NULL AS variant_id, NULL AS variant_nom
       FROM produits p WHERE p.actif = 1 ORDER BY p.nom`
    );
    return rows as ProduitStock[];
  }

  // UNION: products without variants + one row per variant
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT * FROM (
       SELECT p.id AS produit_id,
              CONVERT(p.nom USING utf8mb4) COLLATE utf8mb4_unicode_ci AS nom,
              CONVERT(p.reference USING utf8mb4) COLLATE utf8mb4_unicode_ci AS reference,
              COALESCE(p.stock_magasin, 0) AS stock,
              0 AS variants_count, NULL AS variant_id,
              CAST(NULL AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS variant_nom
       FROM produits p
       WHERE p.actif = 1
         AND NOT EXISTS (SELECT 1 FROM product_variants pv WHERE pv.produit_id = p.id)

       UNION ALL

       SELECT p.id AS produit_id,
              CONVERT(CONCAT(p.nom, ' — ', pv.nom) USING utf8mb4) COLLATE utf8mb4_unicode_ci AS nom,
              CONVERT(COALESCE(NULLIF(pv.reference_sku,''), p.reference) USING utf8mb4) COLLATE utf8mb4_unicode_ci AS reference,
              pv.stock AS stock,
              1 AS variants_count,
              pv.id AS variant_id,
              CONVERT(pv.nom USING utf8mb4) COLLATE utf8mb4_unicode_ci AS variant_nom
       FROM product_variants pv
       JOIN produits p ON p.id = pv.produit_id
       WHERE p.actif = 1
     ) AS combined
     ORDER BY nom ASC`
  );
  return rows as ProduitStock[];
}

// Entrée stock magasin (product-level or variant-level)
export async function createStockEntree(data: {
  produit_id:  number;
  quantite:    number;
  reference?:  string;
  note?:       string;
  user_id?:    number;
  approved_by?: number;
  variant_id?: number;
}) {
  if (!data.approved_by) {
    throw new Error("Écriture de stock interdite sans approbation admin.");
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    let stockApres: number;

    if (data.variant_id) {
      // Variant-level: update product_variants.stock
      await conn.execute(
        `UPDATE product_variants SET stock = stock + ? WHERE id = ? AND produit_id = ?`,
        [data.quantite, data.variant_id, data.produit_id]
      );
      const [[vRow]] = await conn.execute<mysql.RowDataPacket[]>(
        `SELECT stock FROM product_variants WHERE id = ?`, [data.variant_id]
      );
      stockApres = Number((vRow as mysql.RowDataPacket)?.stock ?? 0);
    } else {
      // Product-level: update produits.stock_magasin
      await conn.execute(
        `UPDATE produits SET stock_magasin = COALESCE(stock_magasin, 0) + ? WHERE id = ?`,
        [data.quantite, data.produit_id]
      );
      const [[stockRow]] = await conn.execute<mysql.RowDataPacket[]>(
        `SELECT COALESCE(stock_magasin, 0) AS stock FROM produits WHERE id = ?`,
        [data.produit_id]
      );
      stockApres = Number((stockRow as mysql.RowDataPacket)?.stock ?? 0);
    }

    const noteWithVariant = data.variant_id && !data.note
      ? null
      : data.note ?? null;
    await conn.execute(
      `INSERT INTO stock_mouvements (produit_id, type, quantite, stock_apres, reference, note, user_id, requested_by, approved_by, approved_at, status)
       VALUES (?, 'entree', ?, ?, ?, ?, ?, ?, ?, NOW(), 'approved')`,
      [
        data.produit_id,
        data.quantite,
        stockApres,
        data.reference ?? null,
        noteWithVariant,
        data.user_id ?? null,
        data.user_id ?? null,
        data.approved_by,
      ]
    );

    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// Sortie stock magasin → boutique (product-level or variant-level)
export async function createStockSortie(data: {
  produit_id:  number;
  quantite:    number;
  reference?:  string;
  note?:       string;
  user_id?:    number;
  approved_by?: number;
  variant_id?: number;
}) {
  if (!data.approved_by) {
    throw new Error("Écriture de stock interdite sans approbation admin.");
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    let stockApres: number;

    if (data.variant_id) {
      // Variant-level: decrement variant.stock, increment variant.stock_boutique
      const [[vRow]] = await conn.execute<mysql.RowDataPacket[]>(
        `SELECT stock FROM product_variants WHERE id = ? AND produit_id = ?`,
        [data.variant_id, data.produit_id]
      );
      const available = Number((vRow as mysql.RowDataPacket)?.stock ?? 0);
      if (available < data.quantite) {
        throw new Error(`Stock insuffisant : ${available} disponible(s), ${data.quantite} demandé(s)`);
      }
      await conn.execute(
        `UPDATE product_variants
         SET stock = stock - ?, stock_boutique = stock_boutique + ?
         WHERE id = ?`,
        [data.quantite, data.quantite, data.variant_id]
      );
      stockApres = available - data.quantite;

      // Track transfer in boutique_mouvements (variant-level)
      await conn.execute(
        `INSERT INTO boutique_mouvements (produit_id, type, quantite, motif, ref_commande, admin_id)
         VALUES (?, 'entree', ?, 'Depuis magasin', ?, ?)`,
        [data.produit_id, data.quantite, data.reference ?? null, data.user_id ?? null]
      );
    } else {
      // Product-level: existing logic
      const [[row]] = await conn.execute<mysql.RowDataPacket[]>(
        `SELECT COALESCE(stock_magasin, 0) AS stock FROM produits WHERE id = ?`,
        [data.produit_id]
      );
      const available = Number((row as mysql.RowDataPacket)?.stock ?? 0);
      if (available < data.quantite) {
        throw new Error(`Stock insuffisant : ${available} disponible(s), ${data.quantite} demandé(s)`);
      }
      await conn.execute(
        `UPDATE produits
         SET stock_magasin  = GREATEST(0, COALESCE(stock_magasin, 0) - ?),
             stock_boutique = COALESCE(stock_boutique, 0) + ?
         WHERE id = ?`,
        [data.quantite, data.quantite, data.produit_id]
      );
      stockApres = available - data.quantite;

      // Track in boutique_mouvements + boutique_stock (product-level only)
      await conn.execute(
        `INSERT INTO boutique_mouvements (produit_id, type, quantite, motif, ref_commande, admin_id)
         VALUES (?, 'entree', ?, 'Depuis magasin', ?, ?)`,
        [data.produit_id, data.quantite, data.reference ?? null, data.user_id ?? null]
      );
      await conn.execute(
        `INSERT INTO boutique_stock (produit_id, quantite)
         VALUES (?, ?)
         ON DUPLICATE KEY UPDATE quantite = quantite + VALUES(quantite), updated_at = NOW()`,
        [data.produit_id, data.quantite]
      );
    }

    await conn.execute(
      `INSERT INTO stock_mouvements (produit_id, type, quantite, stock_apres, reference, note, user_id, requested_by, approved_by, approved_at, status)
       VALUES (?, 'retrait', ?, ?, ?, ?, ?, ?, ?, NOW(), 'approved')`,
      [
        data.produit_id,
        data.quantite,
        stockApres,
        data.reference ?? null,
        data.note ?? null,
        data.user_id ?? null,
        data.user_id ?? null,
        data.approved_by,
      ]
    );

    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// Ajustement stock magasin (correction) — product-level or variant-level
export async function createStockAjustement(data: {
  produit_id:  number;
  quantite:    number; // positif = ajout, négatif = retrait
  motif:       string;
  user_id?:    number;
  approved_by?: number;
  variant_id?: number;
}) {
  if (!data.approved_by) {
    throw new Error("Écriture de stock interdite sans approbation admin.");
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const abs  = Math.abs(data.quantite);
    const type = data.quantite >= 0 ? "entree" : "retrait";
    let stockApres: number;

    if (data.variant_id) {
      await conn.execute(
        `UPDATE product_variants SET stock = GREATEST(0, stock + ?) WHERE id = ? AND produit_id = ?`,
        [data.quantite, data.variant_id, data.produit_id]
      );
      const [[vRow]] = await conn.execute<mysql.RowDataPacket[]>(
        `SELECT stock FROM product_variants WHERE id = ?`, [data.variant_id]
      );
      stockApres = Number((vRow as mysql.RowDataPacket)?.stock ?? 0);
    } else {
      await conn.execute(
        `UPDATE produits
         SET stock_magasin = GREATEST(0, COALESCE(stock_magasin, 0) + ?)
         WHERE id = ?`,
        [data.quantite, data.produit_id]
      );
      const [[stockRow]] = await conn.execute<mysql.RowDataPacket[]>(
        `SELECT COALESCE(stock_magasin, 0) AS stock FROM produits WHERE id = ?`,
        [data.produit_id]
      );
      stockApres = Number((stockRow as mysql.RowDataPacket)?.stock ?? 0);
    }

    await conn.execute(
      `INSERT INTO stock_mouvements (produit_id, type, quantite, stock_apres, note, user_id, requested_by, approved_by, approved_at, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW(), 'approved')`,
      [data.produit_id, type, abs, stockApres, data.motif, data.user_id ?? null, data.user_id ?? null, data.approved_by]
    );

    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// ─── Stock Movements ───────────────────────────────────────────────────────────

export interface StockMouvement {
  id:          number;
  produit_id:  number;
  nom_produit: string;
  type:        "entree" | "retrait" | "vente" | "ajustement";
  quantite:    number;
  stock_apres: number;
  reference:   string | null;
  note:        string | null;
  user_id:     number | null;
  created_at:  string;
}

export async function getStockMovementCounts(): Promise<{
  total: number; entrees: number; sorties: number; ajustements: number;
}> {
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT
       COUNT(*) AS total,
       SUM(type = 'entree')              AS entrees,
       SUM(type IN ('retrait','vente'))  AS sorties,
       SUM(type NOT IN ('entree','retrait','vente')) AS ajustements
     FROM stock_mouvements`
  );
  const r = (rows as mysql.RowDataPacket[])[0];
  return {
    total:       Number(r?.total       ?? 0),
    entrees:     Number(r?.entrees     ?? 0),
    sorties:     Number(r?.sorties     ?? 0),
    ajustements: Number(r?.ajustements ?? 0),
  };
}

export async function getStockMovements(opts: {
  type?:   "entree" | "retrait" | "vente" | "sortie" | "tous" | "ajustement";
  search?: string;
  limit?:  number;
  offset?: number;
} = {}): Promise<{ items: StockMouvement[]; total: number }> {
  const { limit = 50, offset = 0, type, search } = opts;
  const conditions: string[] = [];
  const params: (string | number | boolean | null | Buffer)[] = [];

  if (type && type !== "tous") {
    if (type === "sortie") {
      conditions.push("sm.type IN ('retrait','vente')");
    } else {
      conditions.push("sm.type = ?"); params.push(type);
    }
  }
  if (search) { conditions.push("(p.nom LIKE ? OR sm.reference LIKE ?)"); params.push(`%${search}%`, `%${search}%`); }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT sm.*, p.nom AS nom_produit
     FROM stock_mouvements sm
     LEFT JOIN produits p ON p.id = sm.produit_id
     ${where}
     ORDER BY sm.created_at DESC
     LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    params
  );
  const [cnt] = await db.query<mysql.RowDataPacket[]>(
    `SELECT COUNT(*) AS cnt FROM stock_mouvements sm LEFT JOIN produits p ON p.id = sm.produit_id ${where}`,
    params
  );
  return { items: rows as StockMouvement[], total: Number(cnt[0]?.cnt ?? 0) };
}

export async function ensureStockApprovalColumns() {
  const [cols] = await db.execute<mysql.RowDataPacket[]>("SHOW COLUMNS FROM stock_mouvements");
  const names = new Set((cols as mysql.RowDataPacket[]).map((c) => String(c.Field).toLowerCase()));

  const addCol = async (sql: string, col: string) => {
    if (names.has(col)) return;
    try {
      await db.execute(sql);
      names.add(col);
    } catch (e: unknown) {
      const err = e as { code?: string; message?: string };
      if (err?.code !== "ER_DUP_FIELDNAME" && !String(err?.message).includes("Duplicate column")) throw e;
      names.add(col);
    }
  };

  await addCol("ALTER TABLE stock_mouvements ADD COLUMN status VARCHAR(20) NOT NULL DEFAULT 'approved' AFTER created_at", "status");
  await addCol("ALTER TABLE stock_mouvements ADD COLUMN requested_by INT NULL AFTER user_id", "requested_by");
  await addCol("ALTER TABLE stock_mouvements ADD COLUMN approved_by INT NULL AFTER requested_by", "approved_by");
  await addCol("ALTER TABLE stock_mouvements ADD COLUMN approved_at TIMESTAMP NULL AFTER approved_by", "approved_at");
  await addCol("ALTER TABLE stock_mouvements ADD COLUMN variant_id INT NULL AFTER produit_id", "variant_id");

  await db.execute("UPDATE stock_mouvements SET status = 'approved' WHERE status IS NULL OR status = ''");
}

export async function createPendingStockMovement(data: {
  produit_id: number;
  quantite: number;
  type: "entree" | "retrait" | "ajustement";
  reference?: string;
  note?: string;
  user_id?: number;
  variant_id?: number;
}) {
  const [result] = await db.execute<mysql.ResultSetHeader>(
    `INSERT INTO stock_mouvements (
      produit_id, variant_id, type, quantite, stock_apres, reference, note, user_id,
      requested_by, approved_by, approved_at, status, created_at
    ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, NULL, NULL, 'pending', NOW())`,
    [
      data.produit_id,
      data.variant_id ?? null,
      data.type,
      data.quantite,
      data.reference ?? null,
      data.note ?? null,
      data.user_id ?? null,
      data.user_id ?? null,
    ]
  );
  return result.insertId;
}

export async function listPendingStockMovements(): Promise<Array<{
  id: number;
  produit_id: number;
  variant_id: number | null;
  type: "entree" | "retrait" | "ajustement";
  quantite: number;
  reference: string | null;
  note: string | null;
  user_id: number | null;
  requested_by: number | null;
  created_at: string;
  nom_produit: string | null;
}>> {
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT sm.*, p.nom AS nom_produit
     FROM stock_mouvements sm
     LEFT JOIN produits p ON p.id = sm.produit_id
     WHERE sm.status = 'pending'
     ORDER BY sm.created_at DESC`
  );
  return rows as any[];
}

export async function getStockApprovalHistory(limit = 50): Promise<Array<{
  id: number;
  produit_id: number;
  type: string;
  quantite: number;
  status: string;
  reference: string | null;
  note: string | null;
  created_at: string;
  approved_at: string | null;
  nom_produit: string | null;
  action_by: string | null;
  requested_by: string | null;
}>> {
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT sm.id,
            sm.produit_id,
            sm.type,
            sm.quantite,
            sm.status,
            sm.reference,
            sm.note,
            sm.created_at,
            sm.approved_at,
            p.nom AS nom_produit,
            au.nom AS action_by,
            req.nom AS requested_by
     FROM stock_mouvements sm
     LEFT JOIN produits p ON p.id = sm.produit_id
     LEFT JOIN admin_users au ON au.id = sm.approved_by
     LEFT JOIN admin_users req ON req.id = sm.requested_by
     WHERE sm.status IN ('approved', 'rejected')
     ORDER BY COALESCE(sm.approved_at, sm.created_at) DESC
     LIMIT ?`,
    [limit]
  );

  return (rows as mysql.RowDataPacket[]).map((row) => ({
    id: Number(row.id),
    produit_id: Number(row.produit_id),
    type: String(row.type ?? ""),
    quantite: Number(row.quantite ?? 0),
    status: String(row.status ?? ""),
    reference: row.reference ?? null,
    note: row.note ?? null,
    created_at: String(row.created_at ?? ""),
    approved_at: row.approved_at ? String(row.approved_at) : null,
    nom_produit: row.nom_produit ?? null,
    action_by: row.action_by ?? null,
    requested_by: row.requested_by ?? null,
  }));
}

export async function getStockDriftItems(): Promise<Array<{
  produit_id: number;
  nom_produit: string;
  reference: string | null;
  stock_actuel: number;
  stock_derniere_valeur: number;
  ecart: number;
  last_movement_type: string | null;
  last_movement_at: string | null;
}>> {
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `WITH latest AS (
      SELECT sm.produit_id,
             sm.type AS last_movement_type,
             sm.stock_apres AS stock_derniere_valeur,
             sm.created_at AS last_movement_at,
             ROW_NUMBER() OVER (PARTITION BY sm.produit_id ORDER BY sm.created_at DESC) AS rn
      FROM stock_mouvements sm
      WHERE sm.status IN ('approved', 'pending', 'rejected') OR sm.status IS NULL
    )
    SELECT p.id AS produit_id,
           p.nom AS nom_produit,
           p.reference,
           COALESCE(p.stock_magasin, 0) AS stock_actuel,
           COALESCE(l.stock_derniere_valeur, 0) AS stock_derniere_valeur,
           COALESCE(p.stock_magasin, 0) - COALESCE(l.stock_derniere_valeur, 0) AS ecart,
           l.last_movement_type,
           l.last_movement_at
    FROM produits p
    LEFT JOIN latest l ON l.produit_id = p.id AND l.rn = 1
    WHERE p.actif = 1
    ORDER BY ABS(COALESCE(p.stock_magasin, 0) - COALESCE(l.stock_derniere_valeur, 0)) DESC, p.nom ASC
    LIMIT 50`
  );

  return (rows as mysql.RowDataPacket[]).map((row) => ({
    produit_id: Number(row.produit_id),
    nom_produit: String(row.nom_produit ?? "Produit"),
    reference: row.reference ?? null,
    stock_actuel: Number(row.stock_actuel ?? 0),
    stock_derniere_valeur: Number(row.stock_derniere_valeur ?? 0),
    ecart: Number(row.ecart ?? 0),
    last_movement_type: row.last_movement_type ?? null,
    last_movement_at: row.last_movement_at ?? null,
  }));
}

export async function approveStockMovement(id: number, adminId: number, decision: "approve" | "reject") {
  const [[row]] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT * FROM stock_mouvements WHERE id = ? LIMIT 1`,
    [id]
  );
  if (!row) throw new Error("Mouvement introuvable.");
  if (String(row.status).toLowerCase() !== "pending") {
    throw new Error("Ce mouvement n'est plus en attente d'approbation.");
  }

  const produitId = Number(row.produit_id);
  const quantite = Number(row.quantite);
  const variantId = row.variant_id ? Number(row.variant_id) : null;
  const type = String(row.type);

  if (decision === "reject") {
    await db.execute(
      `UPDATE stock_mouvements SET status = 'rejected', approved_by = ?, approved_at = NOW() WHERE id = ?`,
      [adminId, id]
    );
    return { ok: true, approved: false };
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    let stockApres = 0;
    if (type === "entree") {
      if (variantId) {
        await conn.execute(
          `UPDATE product_variants SET stock = stock + ? WHERE id = ? AND produit_id = ?`,
          [quantite, variantId, produitId]
        );
        const [[vRow]] = await conn.execute<mysql.RowDataPacket[]>(
          `SELECT stock FROM product_variants WHERE id = ?`, [variantId]
        );
        stockApres = Number((vRow as mysql.RowDataPacket)?.stock ?? 0);
      } else {
        await conn.execute(
          `UPDATE produits SET stock_magasin = COALESCE(stock_magasin, 0) + ? WHERE id = ?`,
          [quantite, produitId]
        );
        const [[stockRow]] = await conn.execute<mysql.RowDataPacket[]>(
          `SELECT COALESCE(stock_magasin, 0) AS stock FROM produits WHERE id = ?`,
          [produitId]
        );
        stockApres = Number((stockRow as mysql.RowDataPacket)?.stock ?? 0);
      }
    } else if (type === "retrait") {
      if (variantId) {
        const [[vRow]] = await conn.execute<mysql.RowDataPacket[]>(
          `SELECT stock FROM product_variants WHERE id = ? AND produit_id = ?`,
          [variantId, produitId]
        );
        const available = Number((vRow as mysql.RowDataPacket)?.stock ?? 0);
        if (available < quantite) {
          throw new Error(`Stock insuffisant : ${available} disponible(s), ${quantite} demandé(s)`);
        }
        await conn.execute(
          `UPDATE product_variants SET stock = stock - ? WHERE id = ?`,
          [quantite, variantId]
        );
        stockApres = available - quantite;
      } else {
        const [[pRow]] = await conn.execute<mysql.RowDataPacket[]>(
          `SELECT COALESCE(stock_magasin, 0) AS stock FROM produits WHERE id = ?`,
          [produitId]
        );
        const available = Number((pRow as mysql.RowDataPacket)?.stock ?? 0);
        if (available < quantite) {
          throw new Error(`Stock insuffisant : ${available} disponible(s), ${quantite} demandé(s)`);
        }
        await conn.execute(
          `UPDATE produits SET stock_magasin = GREATEST(0, COALESCE(stock_magasin, 0) - ?) WHERE id = ?`,
          [quantite, produitId]
        );
        stockApres = available - quantite;
      }
    } else if (type === "ajustement") {
      const delta = Number(row.quantite);
      if (variantId) {
        await conn.execute(
          `UPDATE product_variants SET stock = GREATEST(0, stock + ?) WHERE id = ? AND produit_id = ?`,
          [delta, variantId, produitId]
        );
        const [[vRow]] = await conn.execute<mysql.RowDataPacket[]>(
          `SELECT stock FROM product_variants WHERE id = ?`, [variantId]
        );
        stockApres = Number((vRow as mysql.RowDataPacket)?.stock ?? 0);
      } else {
        await conn.execute(
          `UPDATE produits SET stock_magasin = GREATEST(0, COALESCE(stock_magasin, 0) + ?) WHERE id = ?`,
          [delta, produitId]
        );
        const [[stockRow]] = await conn.execute<mysql.RowDataPacket[]>(
          `SELECT COALESCE(stock_magasin, 0) AS stock FROM produits WHERE id = ?`,
          [produitId]
        );
        stockApres = Number((stockRow as mysql.RowDataPacket)?.stock ?? 0);
      }
    }

    await conn.execute(
      `UPDATE stock_mouvements
       SET stock_apres = ?, status = 'approved', approved_by = ?, approved_at = NOW()
       WHERE id = ?`,
      [stockApres, adminId, id]
    );

    await conn.commit();
    return { ok: true, approved: true };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/* ─── Admin Users ─── */
export interface AdminUser {
  id:                   number;
  nom:                  string;
  username:             string;
  email:                string | null;
  telephone:            string | null;
  poste:                string | null;
  password_hash:        string;
  role:                 string;
  actif:                boolean;
  permissions:          string | null;
  created_at:           string;
  last_login:           string | null;
  must_change_password: number;
}

export async function ensureAdminUsersCols() {
  const [cols] = await db.execute<mysql.RowDataPacket[]>("SHOW COLUMNS FROM admin_users");
  const names = new Set((cols as mysql.RowDataPacket[]).map((c) => c.Field as string));

  const addCol = async (sql: string, col: string) => {
    if (names.has(col)) return;
    try {
      await db.execute(sql);
      names.add(col);
    } catch (e: unknown) {
      const err = e as { code?: string; message?: string };
      if (err?.code !== "ER_DUP_FIELDNAME" && !String(err?.message).includes("Duplicate column")) throw e;
      names.add(col);
    }
  };

  await addCol("ALTER TABLE admin_users ADD COLUMN username VARCHAR(50) NULL AFTER nom", "username");
  await addCol("ALTER TABLE admin_users ADD COLUMN telephone VARCHAR(30) NULL", "telephone");
  await addCol("ALTER TABLE admin_users ADD COLUMN poste VARCHAR(50) NULL DEFAULT 'staff'", "poste");
  await addCol("ALTER TABLE admin_users ADD COLUMN permissions TEXT NULL", "permissions");
  await addCol("ALTER TABLE admin_users ADD COLUMN must_change_password TINYINT NOT NULL DEFAULT 0", "must_change_password");

  // Populate username for existing rows that have none
  await db.execute(
    "UPDATE admin_users SET username = CONCAT(LOWER(REPLACE(TRIM(nom), ' ', '_')), '_', id) WHERE username IS NULL OR username = ''"
  );

  // Ensure the kent super_admin account exists with correct password (idempotent)
  const KENT_HASH = "$2b$12$4ivze.K3jg8LW7j9RRuzReeqjR2xtXscmGkTbh7rceBFQMI7tcef.";
  try {
    const [kentRows] = await db.execute<mysql.RowDataPacket[]>(
      "SELECT id FROM admin_users WHERE username = 'kent' LIMIT 1"
    );
    if ((kentRows as mysql.RowDataPacket[]).length) {
      // Update existing row to ensure correct hash and role
      await db.execute(
        "UPDATE admin_users SET password_hash = ?, role = 'super_admin', actif = 1 WHERE username = 'kent'",
        [KENT_HASH]
      );
    } else {
      // Generate a unique email to avoid UNIQUE constraint conflicts
      const uniqueEmail = `kent.${Date.now()}@admin.local`;
      await db.execute(
        "INSERT INTO admin_users (nom, username, email, poste, password_hash, role, actif) VALUES ('Kent','kent',?,'Administrateur',?,?,1)",
        [uniqueEmail, KENT_HASH, "super_admin"]
      );
    }
  } catch (e) {
    console.error("[ensureAdminUsersCols] kent seed failed:", e);
  }
}

export async function getAdminByEmail(email: string): Promise<AdminUser | null> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT * FROM admin_users WHERE email = ? AND actif = 1 LIMIT 1",
    [email]
  );
  return (rows[0] as AdminUser) ?? null;
}

export async function getAdminByUsername(username: string): Promise<AdminUser | null> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT * FROM admin_users WHERE username = ? AND actif = 1 LIMIT 1",
    [username]
  );
  return (rows[0] as AdminUser) ?? null;
}

export async function getAdminById(id: number): Promise<AdminUser | null> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT * FROM admin_users WHERE id = ? LIMIT 1",
    [id]
  );
  return (rows[0] as AdminUser) ?? null;
}

export async function listAdminUsers(): Promise<AdminUser[]> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT id, nom, username, email, telephone, poste, role, actif, permissions, created_at, last_login FROM admin_users ORDER BY id ASC"
  );
  return rows as AdminUser[];
}

export async function createAdminUser(data: {
  nom: string; username: string; email?: string | null;
  telephone?: string | null; poste?: string | null;
  password_hash: string; role: string; must_change_password?: boolean;
}) {
  await db.execute(
    "INSERT INTO admin_users (nom, username, email, telephone, poste, password_hash, role, must_change_password) VALUES (?,?,?,?,?,?,?,?)",
    [data.nom, data.username, data.email ?? null, data.telephone ?? null, data.poste ?? "staff", data.password_hash, data.role, data.must_change_password ? 1 : 0]
  );
}

export async function updateAdminLastLogin(id: number) {
  await db.execute("UPDATE admin_users SET last_login = NOW() WHERE id = ?", [id]);
}

export async function updateAdminPassword(id: number, hash: string, clearFlag = false) {
  const extra = clearFlag ? ", must_change_password = 0" : "";
  await db.execute(`UPDATE admin_users SET password_hash = ?${extra} WHERE id = ?`, [hash, id]);
}

export async function updateUtilisateurPassword(id: number, hash: string) {
  await db.execute(
    "UPDATE utilisateurs SET mot_de_passe = ?, must_change_password = 0 WHERE id = ?",
    [hash, id]
  );
}

export async function updateAdminUser(id: number, data: Partial<Omit<AdminUser, "id" | "password_hash">>) {
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (data.nom       !== undefined) { sets.push("nom = ?");       vals.push(data.nom); }
  if (data.username  !== undefined) { sets.push("username = ?");  vals.push(data.username); }
  if (data.email     !== undefined) { sets.push("email = ?");     vals.push(data.email); }
  if (data.telephone !== undefined) { sets.push("telephone = ?"); vals.push(data.telephone); }
  if (data.poste     !== undefined) { sets.push("poste = ?");     vals.push(data.poste); }
  if (data.role      !== undefined) { sets.push("role = ?");      vals.push(data.role); }
  if (data.actif     !== undefined) { sets.push("actif = ?");     vals.push(data.actif ? 1 : 0); }
  if (data.permissions !== undefined) { sets.push("permissions = ?"); vals.push(data.permissions); }
  if (!sets.length) return;
  vals.push(id);
  await db.execute(`UPDATE admin_users SET ${sets.join(", ")} WHERE id = ?`, vals as mysql.ExecuteValues);
}

export async function deleteAdminUser(id: number) {
  await db.execute("DELETE FROM admin_users WHERE id = ?", [id]);
}

// ─── Utilisateurs métier ───────────────────────────────────────────────────────

export interface Utilisateur {
  id:             number;
  nom:            string;
  username:       string | null;
  email:          string | null;
  telephone:      string | null;
  numero_plaque:  string | null;
  poste:          "Administrateur" | "Commercial" | "Responsable" | "Livreur";
  actif:          number;
  date_creation:  string;
  permissions:    string | null; // JSON, same format as admin_users.permissions
}

export interface Permission {
  id:          number;
  nom:         string;
  description: string | null;
  module:      string | null;
}

export async function ensureUtilisateursCols() {
  try { await db.execute("ALTER TABLE utilisateurs ADD COLUMN username VARCHAR(50) NULL AFTER nom"); } catch { /* already exists */ }
  try { await db.execute("ALTER TABLE utilisateurs ADD COLUMN permissions TEXT NULL"); } catch { /* already exists */ }
  try { await db.execute("ALTER TABLE utilisateurs ADD COLUMN must_change_password TINYINT NOT NULL DEFAULT 0"); } catch { /* already exists */ }
  try { await db.execute("ALTER TABLE utilisateurs ADD COLUMN numero_plaque VARCHAR(30) NULL"); } catch { /* already exists */ }
}

export async function ensureOrderLivreurCols() {
  const cols = [
    "ALTER TABLE orders ADD COLUMN livreur_id INT NULL",
    "ALTER TABLE orders ADD COLUMN livraison_note TEXT NULL",
    "ALTER TABLE orders ADD COLUMN livraison_statut VARCHAR(20) NULL",
    "ALTER TABLE orders ADD COLUMN updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP",
  ];
  for (const sql of cols) {
    try { await db.execute(sql); } catch { /* already exists */ }
  }
}

// Migrate livreurs from admin_users to utilisateurs (one-time, idempotent)
export async function migrateAdminLivreursToTeam() {
  const [livreurs] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT id, nom, username, email, telephone, password_hash FROM admin_users WHERE poste = 'Livreur' AND actif = 1"
  );
  for (const l of livreurs as mysql.RowDataPacket[]) {
    // Skip if username already exists in utilisateurs
    const [existing] = await db.execute<mysql.RowDataPacket[]>(
      "SELECT id FROM utilisateurs WHERE username = ? LIMIT 1", [l.username]
    );
    if ((existing as mysql.RowDataPacket[]).length === 0) {
      await db.execute(
        "INSERT INTO utilisateurs (nom, username, email, telephone, poste, mot_de_passe, actif) VALUES (?,?,?,?,?,?,1)",
        [l.nom, l.username, l.email ?? null, l.telephone ?? null, "Livreur", l.password_hash]
      );
    }
    // Deactivate from admin_users
    await db.execute("UPDATE admin_users SET actif = 0 WHERE id = ?", [l.id]);
  }
}

export async function listUtilisateurs(): Promise<Utilisateur[]> {
  await ensureUtilisateursCols();
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT id, nom, username, email, telephone, numero_plaque, poste, actif, date_creation, permissions FROM utilisateurs WHERE actif = 1 ORDER BY date_creation DESC"
  );
  return rows as Utilisateur[];
}

export async function getUtilisateurById(id: number): Promise<Utilisateur | null> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT id, nom, username, email, telephone, numero_plaque, poste, actif, date_creation, permissions FROM utilisateurs WHERE id = ? LIMIT 1",
    [id]
  );
  return (rows[0] as Utilisateur) ?? null;
}

export async function getUtilisateurByUsername(username: string): Promise<(Utilisateur & { mot_de_passe: string }) | null> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT id, nom, username, email, telephone, numero_plaque, poste, actif, date_creation, permissions, mot_de_passe, must_change_password FROM utilisateurs WHERE username = ? AND actif = 1 LIMIT 1",
    [username]
  );
  return (rows[0] as (Utilisateur & { mot_de_passe: string })) ?? null;
}

export async function createUtilisateur(data: {
  nom: string; username?: string; email?: string; telephone?: string;
  numero_plaque?: string; poste: string; motDePasse: string; mustChangePassword?: boolean;
}): Promise<number> {
  await ensureUtilisateursCols();
  const [res] = await db.execute<mysql.ResultSetHeader>(
    "INSERT INTO utilisateurs (nom, username, email, telephone, numero_plaque, poste, mot_de_passe, must_change_password) VALUES (?,?,?,?,?,?,?,?)",
    [data.nom, data.username ?? null, data.email ?? null, data.telephone ?? null, data.numero_plaque ?? null, data.poste, data.motDePasse, data.mustChangePassword ? 1 : 0]
  );
  return res.insertId;
}

export async function updateUtilisateur(id: number, data: {
  nom?: string; username?: string; email?: string; telephone?: string;
  numero_plaque?: string; poste?: string; actif?: number; motDePasse?: string; permissions?: string | null;
}) {
  const fields: string[] = [];
  const values: (string | number | boolean | null | Buffer)[] = [];
  if (data.nom           !== undefined) { fields.push("nom = ?");           values.push(data.nom); }
  if (data.username      !== undefined) { fields.push("username = ?");      values.push(data.username ?? null); }
  if (data.email         !== undefined) { fields.push("email = ?");         values.push(data.email); }
  if (data.telephone     !== undefined) { fields.push("telephone = ?");     values.push(data.telephone); }
  if (data.numero_plaque !== undefined) { fields.push("numero_plaque = ?"); values.push(data.numero_plaque ?? null); }
  if (data.poste         !== undefined) { fields.push("poste = ?");         values.push(data.poste); }
  if (data.permissions   !== undefined) { fields.push("permissions = ?");   values.push(data.permissions ?? null); }
  if (data.actif         !== undefined) { fields.push("actif = ?");         values.push(data.actif); }
  if (data.motDePasse    !== undefined) { fields.push("mot_de_passe = ?");  values.push(data.motDePasse); }
  if (fields.length === 0) return;
  values.push(id);
  await db.execute(`UPDATE utilisateurs SET ${fields.join(", ")} WHERE id = ?`, values);
}

export async function deleteUtilisateur(id: number) {
  // Soft-delete: utilisateurs has FK references from 12+ operational tables
  // (documents, achats, paiements, mouvements_stock, etc.) — physical DELETE
  // would cascade-fail. Deactivation preserves all historical data.
  await db.execute("UPDATE utilisateurs SET actif = 0 WHERE id = ?", [id]);
}

export async function listPermissions(): Promise<Permission[]> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT id, nom, description, module FROM permissions ORDER BY module, id ASC"
  );
  return rows as Permission[];
}

/** Returns a map of utilisateur_id → distinct module keys from JSON permissions */
export async function listAllUtilisateurModules(): Promise<Record<number, string[]>> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT id, permissions FROM utilisateurs WHERE actif = 1 AND permissions IS NOT NULL"
  );
  const map: Record<number, string[]> = {};
  for (const r of rows as mysql.RowDataPacket[]) {
    try {
      const perms = JSON.parse(r.permissions as string);
      map[Number(r.id)] = Object.keys(perms);
    } catch { /* ignore malformed JSON */ }
  }
  return map;
}

export async function getUtilisateurPermissions(utilisateurId: number): Promise<number[]> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT permission_id FROM utilisateur_permissions WHERE utilisateur_id = ?",
    [utilisateurId]
  );
  return (rows as mysql.RowDataPacket[]).map(r => Number(r.permission_id));
}

export async function setUtilisateurPermissions(utilisateurId: number, permissionIds: number[]) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute("DELETE FROM utilisateur_permissions WHERE utilisateur_id = ?", [utilisateurId]);
    if (permissionIds.length > 0) {
      const placeholders = permissionIds.map(() => "(?,?)").join(",");
      const values = permissionIds.flatMap(pid => [utilisateurId, pid]);
      await conn.execute(
        `INSERT IGNORE INTO utilisateur_permissions (utilisateur_id, permission_id) VALUES ${placeholders}`,
        values
      );
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/* ─── Settings — in-memory cache 5 min TTL ─── */
let _settingsCache: { data: Record<string, string>; expiresAt: number } | null = null;

function invalidateSettingsCache() { _settingsCache = null; }

async function loadSettings(): Promise<Record<string, string>> {
  const now = Date.now();
  if (_settingsCache && _settingsCache.expiresAt > now) return _settingsCache.data;
  const [rows] = await db.execute<mysql.RowDataPacket[]>("SELECT `key`, `value` FROM settings");
  const data = Object.fromEntries(rows.map((r) => [r.key, r.value ?? ""]));
  _settingsCache = { data, expiresAt: now + 5 * 60_000 };
  return data;
}

export async function getSettings(): Promise<Record<string, string>> {
  return loadSettings();
}

export async function getSetting(key: string): Promise<string> {
  const all = await loadSettings();
  // Key already cached — return immediately
  if (key in all) return all[key] ?? "";
  // Key not in cache (new key) — fall back to direct query without poisoning cache
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT `value` FROM settings WHERE `key` = ?", [key]
  );
  return (rows[0]?.value as string) ?? "";
}

export async function setSetting(key: string, value: string) {
  await db.execute(
    "INSERT INTO settings (`key`, `value`) VALUES (?,?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)",
    [key, value]
  );
  invalidateSettingsCache();
}

export async function setSettings(entries: Record<string, string>) {
  const pairs = Object.entries(entries);
  if (!pairs.length) return;
  const placeholders = pairs.map(() => "(?,?)").join(",");
  const values = pairs.flatMap(([k, v]) => [k, v]);
  await db.execute(
    `INSERT INTO settings (\`key\`, \`value\`) VALUES ${placeholders} ON DUPLICATE KEY UPDATE \`value\` = VALUES(\`value\`)`,
    values
  );
  invalidateSettingsCache();
}

/* ─── Delivery Zones ─── */
export interface DeliveryZone {
  id:          number;
  nom:         string;
  fee:         number;
  actif:       boolean;
  sort_order:  number;
  prix_libre:  boolean;
}

export async function getDeliveryZones(activeOnly = false): Promise<DeliveryZone[]> {
  const where = activeOnly ? "WHERE actif = 1" : "";
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT * FROM delivery_zones ${where} ORDER BY sort_order ASC, id ASC`
  );
  return rows.map(r => ({ ...r, actif: Boolean(r.actif), prix_libre: Boolean(r.prix_libre) })) as DeliveryZone[];
}

export async function upsertDeliveryZone(zone: Omit<DeliveryZone, "id"> & { id?: number }) {
  if (zone.id) {
    await db.execute(
      "UPDATE delivery_zones SET nom=?, fee=?, actif=?, sort_order=?, prix_libre=? WHERE id=?",
      [zone.nom, zone.fee, zone.actif ? 1 : 0, zone.sort_order, zone.prix_libre ? 1 : 0, zone.id]
    );
  } else {
    await db.execute(
      "INSERT INTO delivery_zones (nom, fee, actif, sort_order, prix_libre) VALUES (?,?,?,?,?)",
      [zone.nom, zone.fee, zone.actif ? 1 : 0, zone.sort_order, zone.prix_libre ? 1 : 0]
    );
  }
}

export async function deleteDeliveryZone(id: number) {
  await db.execute("DELETE FROM delivery_zones WHERE id = ?", [id]);
}

/* ─── Orders ─── */
export interface Order {
  id:                number;
  reference:         string;
  nom:               string;
  telephone:         string;
  adresse:           string;
  zone_livraison:    string;
  delivery_fee:      number;
  note:              string;
  items:             string;
  subtotal:          number;
  total:             number;
  status:            string;
  statut_paiement:   string | null;
  payment_mode:      string | null;
  mm_transaction_ref: string | null;
  lien_localisation: string | null;
  coupon_code:       string | null;
  coupon_remise:     number | null;
  ref_code:          string | null;
  created_at:        string;
}

export async function listOrders(limit = 50, offset = 0): Promise<Order[]> {
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT id, reference, nom, telephone, adresse, zone_livraison, delivery_fee,
            items, subtotal, total, status, statut_paiement,
            livreur_id, livraison_statut, created_at, updated_at
     FROM orders ORDER BY created_at DESC LIMIT ${limit} OFFSET ${offset}`
  );
  return rows as Order[];
}

export async function countOrders(): Promise<number> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT COUNT(*) as cnt FROM orders"
  );
  return Number(rows[0]?.cnt ?? 0);
}

async function ensureOrderLifecycleCols() {
  const pool = db as mysql.Pool;
  for (const ddl of [
    "ALTER TABLE orders ADD COLUMN stock_boutique_deducted TINYINT(1) NOT NULL DEFAULT 0",
    "ALTER TABLE orders ADD COLUMN finance_entry_id INT NULL",
    "ALTER TABLE orders ADD COLUMN vente_facture_id INT NULL",
    "ALTER TABLE factures ADD COLUMN source VARCHAR(30) NULL",
    "ALTER TABLE factures ADD COLUMN order_id INT NULL",
  ]) {
    try {
      await pool.execute(ddl);
    } catch (err: unknown) {
      const code = (err as { code?: string }).code;
      if (code !== "ER_DUP_FIELDNAME" && code !== "ER_NO_SUCH_TABLE") throw err;
    }
  }
}

export async function updateOrderStatus(id: number, status: string) {
  if (status === "delivered") {
    await db.execute(
      "UPDATE orders SET status = ?, delivered_at = NOW() WHERE id = ?",
      [status, id]
    );
  } else {
    await db.execute("UPDATE orders SET status = ? WHERE id = ?", [status, id]);
  }
}

// ─── Entrepôts ────────────────────────────────────────────────────────────────

export interface Entrepot {
  id: number;
  nom: string;
  telephone: string | null;
  adresse: string | null;
  notes: string | null;
  actif: boolean;
}

export async function ensureEntrepotsTable(): Promise<void> {
  return runOnce("entrepots", async () => {
    await db.execute(`CREATE TABLE IF NOT EXISTS entrepots (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      nom VARCHAR(150) NOT NULL,
      telephone VARCHAR(30) NULL,
      adresse TEXT NULL,
      notes TEXT NULL,
      actif TINYINT(1) NOT NULL DEFAULT 1,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);
    try { await db.execute(`ALTER TABLE produits ADD COLUMN entrepot_id INT UNSIGNED NULL`); } catch { /* exists */ }
    try { await db.execute(`ALTER TABLE produits ADD COLUMN prix_entrepot DECIMAL(10,2) NULL`); } catch { /* exists */ }
  });
}

export async function listEntrepots(): Promise<Entrepot[]> {
  await ensureEntrepotsTable();
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT id, nom, telephone, adresse, notes, actif FROM entrepots ORDER BY nom"
  );
  return (rows as mysql.RowDataPacket[]).map(r => ({
    id:        Number(r.id),
    nom:       r.nom as string,
    telephone: (r.telephone ?? null) as string | null,
    adresse:   (r.adresse ?? null) as string | null,
    notes:     (r.notes ?? null) as string | null,
    actif:     Boolean(r.actif),
  }));
}

export async function upsertEntrepot(data: Partial<Entrepot> & { nom: string }): Promise<number> {
  await ensureEntrepotsTable();
  if (data.id) {
    await db.execute(
      `UPDATE entrepots SET nom = ?, telephone = ?, adresse = ?, notes = ?, actif = ? WHERE id = ?`,
      [data.nom, data.telephone ?? null, data.adresse ?? null, data.notes ?? null, data.actif !== false ? 1 : 0, data.id]
    );
    return data.id;
  }
  const [result] = await db.execute<mysql.ResultSetHeader>(
    `INSERT INTO entrepots (nom, telephone, adresse, notes, actif) VALUES (?, ?, ?, ?, ?)`,
    [data.nom, data.telephone ?? null, data.adresse ?? null, data.notes ?? null, data.actif !== false ? 1 : 0]
  );
  return result.insertId;
}

export async function deleteEntrepot(id: number): Promise<void> {
  await db.execute("DELETE FROM entrepots WHERE id = ?", [id]);
}

export async function getProductEntrepotsForRefs(
  refs: string[]
): Promise<Record<string, { entrepot_nom: string; telephone: string | null; prix_entrepot: number | null }>> {
  if (!refs.length) return {};
  const placeholders = refs.map(() => "?").join(",");
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT p.reference, p.prix_entrepot, e.nom AS entrepot_nom, e.telephone
     FROM produits p
     JOIN entrepots e ON p.entrepot_id = e.id
     WHERE p.reference IN (${placeholders}) AND p.entrepot_id IS NOT NULL`,
    refs
  );
  const map: Record<string, { entrepot_nom: string; telephone: string | null; prix_entrepot: number | null }> = {};
  for (const r of rows as mysql.RowDataPacket[]) {
    map[r.reference as string] = {
      entrepot_nom:  r.entrepot_nom as string,
      telephone:     (r.telephone ?? null) as string | null,
      prix_entrepot: r.prix_entrepot != null ? Number(r.prix_entrepot) : null,
    };
  }
  return map;
}

export async function updateOrderFields(id: number, data: {
  nom?:               string;
  telephone?:         string;
  adresse?:           string;
  zone_livraison?:    string;
  note?:              string;
  delivery_fee?:      number;
  subtotal?:          number;
  total?:             number;
  items?:             string;
  statut_paiement?:   string;
  lien_localisation?: string | null;
}) {
  const sets:   string[]                        = [];
  const params: (string | number | null)[] = [];
  if (data.nom               !== undefined) { sets.push("nom = ?");               params.push(data.nom); }
  if (data.telephone         !== undefined) { sets.push("telephone = ?");         params.push(data.telephone); }
  if (data.adresse           !== undefined) { sets.push("adresse = ?");           params.push(data.adresse); }
  if (data.zone_livraison    !== undefined) { sets.push("zone_livraison = ?");    params.push(data.zone_livraison); }
  if (data.note              !== undefined) { sets.push("note = ?");              params.push(data.note); }
  if (data.delivery_fee      !== undefined) { sets.push("delivery_fee = ?");      params.push(data.delivery_fee); }
  if (data.subtotal          !== undefined) { sets.push("subtotal = ?");          params.push(data.subtotal); }
  if (data.total             !== undefined) { sets.push("total = ?");             params.push(data.total); }
  if (data.items             !== undefined) { sets.push("items = ?");             params.push(data.items); }
  if (data.statut_paiement   !== undefined) { sets.push("statut_paiement = ?");   params.push(data.statut_paiement); }
  if (data.lien_localisation !== undefined) { sets.push("lien_localisation = ?"); params.push(data.lien_localisation ?? null); }
  if (sets.length === 0) return;
  params.push(id);
  await db.execute(`UPDATE orders SET ${sets.join(", ")} WHERE id = ?`, params);
}

export async function deleteOrder(id: number) {
  const [[order]] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT finance_entry_id, vente_facture_id, reference FROM orders WHERE id = ? LIMIT 1", [id]
  );
  await db.execute("DELETE FROM order_events WHERE order_id = ?", [id]);
  await db.execute("DELETE FROM orders WHERE id = ?", [id]);
  // Clean up linked finance entry (rentree created by applyOrderPaidEffects)
  if (order?.finance_entry_id) {
    await db.execute("DELETE FROM finance_entries WHERE id = ?", [order.finance_entry_id]).catch(() => {});
  }
  // Clean up all finance entries linked to this order reference
  if (order?.reference) {
    await db.execute(
      "DELETE FROM finance_entries WHERE CONVERT(description USING utf8mb4) COLLATE utf8mb4_unicode_ci LIKE ?",
      [`%${order.reference}%`]
    ).catch(() => {});
  }
  // Delete the auto-created facture linked to this order
  if (order?.vente_facture_id) {
    await db.execute("DELETE FROM factures WHERE id = ?", [order.vente_facture_id]).catch(() => {});
  } else {
    await db.execute("DELETE FROM factures WHERE order_id = ?", [id]).catch(() => {});
  }
  // Also delete the linked livraison
  await db.execute("DELETE FROM livraisons_ventes WHERE order_id = ?", [id]).catch(() => {});
  invalidateVentesStats();
}

export async function getOrderById(id: number): Promise<Order | null> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT id, reference, nom, telephone, adresse, zone_livraison, delivery_fee,
            note, items, subtotal, total, status, statut_paiement, payment_mode,
            mm_transaction_ref, lien_localisation, coupon_code, coupon_remise, ref_code,
            livreur_id, livraison_statut, stock_boutique_deducted, finance_entry_id,
            vente_facture_id, created_at, updated_at
     FROM orders WHERE id = ? LIMIT 1`,
    [id]
  );
  return (rows[0] as Order) ?? null;
}

export async function createOrder(data: {
  nom: string;
  telephone: string;
  adresse: string;
  zone_livraison: string;
  delivery_fee: number;
  note: string;
  items: Array<{ id: number; nom: string; reference: string; prix_unitaire?: number; prix?: number; qty: number; total: number }>;
  subtotal: number;
  total: number;
}): Promise<number> {
  await ensureOrderLifecycleCols();
  // Generate reference CMD-YYYYMMDD-XXXX
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10).replace(/-/g, "");
  const rand = Math.floor(1000 + Math.random() * 9000);
  const reference = `CMD-${dateStr}-${rand}`;

  const [result] = await db.execute<mysql.ResultSetHeader>(
    `INSERT INTO orders (reference, nom, telephone, adresse, zone_livraison, delivery_fee, note, items, subtotal, total, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
    [reference, data.nom, data.telephone, data.adresse, data.zone_livraison,
     data.delivery_fee, data.note, JSON.stringify(data.items), data.subtotal, data.total]
  );
  return result.insertId;
}

function parseOrderItems(items: unknown): Array<{
  id?: number; produit_id?: number; nom?: string; reference?: string;
  qty?: number; quantite?: number; prix_unitaire?: number; prix?: number; total?: number;
}> {
  if (Array.isArray(items)) return items as ReturnType<typeof parseOrderItems>;
  if (typeof items !== "string") return [];
  try {
    const parsed = JSON.parse(items);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function orderPaymentModeToFinanceMode(mode?: string | null): FinanceEntry["mode_paiement"] {
  if (mode === "moov_direct" || mode === "moov_money") return "moov_money";
  if (mode === "yas_direct" || mode === "tmoney" || mode === "mix_by_yas") return "tmoney";
  if (mode === "virement" || mode === "virement_bancaire") return "virement_bancaire";
  return "especes";
}

export async function ensureOrderVente(
  orderId: number,
  actor?: { id?: number; nom?: string }
): Promise<number | null> {
  await ensureOrderLifecycleCols();
  const [[order]] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT * FROM orders WHERE id = ? LIMIT 1", [orderId]
  );
  if (!order) return null;

  let factureId = order.vente_facture_id ? Number(order.vente_facture_id) : null;

  // If facture exists but admin_id not yet set, stamp the confirming actor (first write wins)
  if (factureId && actor?.id) {
    await db.execute(
      "UPDATE factures SET admin_id = ? WHERE id = ? AND admin_id IS NULL",
      [actor.id, factureId]
    ).catch(() => {});
  }

  // Create facture once — actor.id stored as admin_id (vendeur = first confirming admin)
  if (!factureId) {
    const items = parseOrderItems(order.items).map(item => {
      const qty = Number(item.qty ?? item.quantite ?? 1);
      const prix = Number(item.prix_unitaire ?? item.prix ?? 0);
      return {
        produit_id: Number(item.id ?? item.produit_id ?? 0),
        nom:        String(item.nom ?? "Produit"),
        reference:  String(item.reference ?? ""),
        qty, prix,
        total: Number(item.total ?? prix * qty),
      };
    });
    if (items.length === 0) return null;

    const reference = generateVenteRef("VS");
    const [result] = await db.execute<mysql.ResultSetHeader>(
      `INSERT INTO factures
         (reference, client_nom, client_tel, items, sous_total, remise, total,
          avec_livraison, adresse_livraison, contact_livraison, lien_localisation,
          mode_paiement, statut_paiement, statut, note, source, order_id, admin_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        reference,
        String(order.nom ?? "").trim().toUpperCase(),
        order.telephone ?? null,
        JSON.stringify(items),
        Number(order.subtotal ?? 0),
        0,
        Number(order.total ?? 0),
        1,
        order.adresse         ?? null,
        order.telephone       ?? null,
        order.lien_localisation ?? null,
        orderPaymentModeToFinanceMode(order.payment_mode as string | null),
        order.statut_paiement === "paye" ? "paye_total" : (order.statut_paiement ?? "non_paye"),
        "valide",
        `Commande site ${order.reference}`,
        "site_order",
        orderId,
        actor?.id ?? null,
      ]
    );
    factureId = result.insertId;
    await db.execute("UPDATE orders SET vente_facture_id = ? WHERE id = ?", [factureId, orderId]);

    if (order.nom && order.telephone) {
      await syncBoutiqueClient(String(order.nom), String(order.telephone)).catch(() => {});
    }
  }

  // Create vente finance entry once when order is delivered
  const isDelivered = ["delivered", "livree", "livre", "livré"].includes(String(order.status ?? ""));
  if (isDelivered && !order.finance_entry_id) {
    // Deduct entrepôt cost so finance entry = margin only
    const parsedItems = parseOrderItems(order.items);
    const refs = parsedItems.map(i => String(i.reference ?? "")).filter(Boolean);
    let entrepotCost = 0;
    if (refs.length > 0) {
      try {
        const placeholders = refs.map(() => "?").join(",");
        const [entrepotRows] = await db.query<mysql.RowDataPacket[]>(
          `SELECT p.reference, p.prix_entrepot FROM produits p
           WHERE p.reference IN (${placeholders}) AND p.entrepot_id IS NOT NULL AND p.prix_entrepot IS NOT NULL`,
          refs
        );
        const eMap = new Map<string, number>();
        for (const r of entrepotRows as mysql.RowDataPacket[]) {
          if (r.prix_entrepot != null) eMap.set(r.reference as string, Number(r.prix_entrepot));
        }
        for (const item of parsedItems) {
          const pe = eMap.get(String(item.reference ?? ""));
          if (pe != null) entrepotCost += pe * Number(item.qty ?? item.quantite ?? 1);
        }
      } catch { /* non-fatal — proceed with full amount */ }
    }
    const montant = Math.max(0, Number(order.subtotal ?? 0) - Number(order.coupon_remise ?? 0) - entrepotCost);
    if (montant > 0) {
      const entryId = await createFinanceEntry({
        type:          "vente",
        montant,
        mode_paiement: orderPaymentModeToFinanceMode(order.payment_mode as string | null) ?? "especes",
        description:   `Commande site livrée — ${order.reference}${entrepotCost > 0 ? ` (marge nette, coût entrepôt ${entrepotCost} FCFA déduit)` : ""}`,
        date_entree:   new Date().toISOString().slice(0, 10),
        admin_id:      actor?.id,
        admin_nom:     actor?.nom,
      }).catch(() => null);
      if (entryId) {
        await db.execute("UPDATE orders SET finance_entry_id = ? WHERE id = ?", [entryId, orderId]).catch(() => {});
      }
    }
  }

  return factureId;
}

export async function applyOrderDeliveredEffects(orderId: number, actor?: string): Promise<void> {
  await ensureOrderLifecycleCols();
  await ensureBoutiqueStockPopulated();
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute<mysql.RowDataPacket[]>(
      `SELECT id, reference, items, stock_boutique_deducted
       FROM orders WHERE id = ? FOR UPDATE`,
      [orderId]
    );
    const order = rows[0];
    if (!order || Number(order.stock_boutique_deducted ?? 0) === 1) {
      await conn.commit();
      return;
    }

    const items = parseOrderItems(order.items);
    for (const item of items) {
      const produitId = Number(item.id ?? item.produit_id ?? 0);
      const qty = Number(item.qty ?? item.quantite ?? 1);
      if (!produitId || qty <= 0) continue;

      const [stockRows] = await conn.execute<mysql.RowDataPacket[]>(
        "SELECT quantite FROM boutique_stock WHERE produit_id = ? LIMIT 1", [produitId]
      );
      const dispo = Number(stockRows[0]?.quantite ?? 0);
      if (dispo < qty) {
        throw new Error(`Stock boutique insuffisant pour "${item.nom ?? item.reference ?? produitId}" (dispo: ${dispo}, demandé: ${qty})`);
      }
    }

    for (const item of items) {
      const produitId = Number(item.id ?? item.produit_id ?? 0);
      const qty = Number(item.qty ?? item.quantite ?? 1);
      if (!produitId || qty <= 0) continue;

      await conn.execute(
        "UPDATE boutique_stock SET quantite = GREATEST(0, quantite - ?), updated_at = NOW() WHERE produit_id = ?",
        [qty, produitId]
      );
      await conn.execute(
        `INSERT INTO boutique_mouvements (produit_id, type, quantite, motif, ref_commande, admin_id)
         VALUES (?,?,?,?,?,NULL)`,
        [produitId, "sortie", qty, "Commande site livrée", order.reference]
      );
      try {
        await conn.execute(
          `UPDATE produits p
           JOIN boutique_stock bs ON bs.produit_id = p.id
           SET p.stock_boutique = bs.quantite
           WHERE p.id = ?`,
          [produitId]
        );
      } catch { /* stock_boutique column may not exist */ }
    }

    await conn.execute("UPDATE orders SET stock_boutique_deducted = 1 WHERE id = ?", [orderId]);
    await conn.execute(
      "INSERT INTO order_events (order_id, status, note, created_by) VALUES (?,?,?,?)",
      [orderId, "stock_boutique", "Stock boutique décrémenté automatiquement", actor ?? ""]
    );
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function applyOrderPaidEffects(orderId: number, actor?: string): Promise<void> {
  await ensureOrderLifecycleCols();
  const [[order]] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT id, reference, nom, telephone, total, coupon_remise, payment_mode, finance_entry_id
     FROM orders WHERE id = ? LIMIT 1`,
    [orderId]
  );
  if (!order || order.finance_entry_id) return;

  const entryId = await createFinanceEntry({
    type:          "rentree",
    mode_paiement: orderPaymentModeToFinanceMode(order.payment_mode as string | null) ?? "especes",
    categorie:     "Commande site",
    description:   `Commande site ${order.reference} – ${order.nom ?? order.telephone}`,
    montant:       Math.max(0, Number(order.total ?? 0) - Number(order.coupon_remise ?? 0)),
    date_entree:   new Date().toISOString().slice(0, 10),
  });
  await db.execute("UPDATE orders SET finance_entry_id = ? WHERE id = ?", [entryId, orderId]);
  await addOrderEvent(orderId, "finance", "Entrée caisse créée automatiquement", actor ?? "");
}

/* ─── Order Events (timeline) ─── */
export interface OrderEvent {
  id:         number;
  order_id:   number;
  status:     string;
  note:       string;
  created_by: string;
  created_at: string;
}

export async function addOrderEvent(
  order_id: number, status: string, note = "", created_by = ""
) {
  await db.execute(
    "INSERT INTO order_events (order_id, status, note, created_by) VALUES (?,?,?,?)",
    [order_id, status, note, created_by]
  );
}

export async function getOrderEvents(order_id: number): Promise<OrderEvent[]> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT * FROM order_events WHERE order_id = ? AND status NOT IN ('stock_boutique', 'finance') ORDER BY created_at ASC",
    [order_id]
  );
  return rows as OrderEvent[];
}

/* ─── Stats for dashboard ─── */
export async function getDashboardStats() {
  const [ordersRow] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT COUNT(*) as cnt, COALESCE(SUM(subtotal),0) as revenue FROM orders WHERE DATE(created_at) >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)"
  );
  const [productsRow] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT COUNT(*) as cnt FROM produits WHERE actif = 1"
  );
  const [messagesRow] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT COUNT(*) as cnt FROM whatsapp_messages WHERE direction='in' AND read_at IS NULL"
  ).catch(() => [[{ cnt: 0 }]] as unknown as [mysql.RowDataPacket[], mysql.FieldPacket[]]);

  const [recentOrders] = await db.query<mysql.RowDataPacket[]>(
    `SELECT id, reference, nom, telephone, zone_livraison, subtotal, total, status, statut_paiement, created_at
     FROM orders ORDER BY created_at DESC LIMIT 5`
  ).catch(() => [[] as mysql.RowDataPacket[], [] as mysql.FieldPacket[]]);

  return {
    orders30d:       Number(ordersRow[0]?.cnt ?? 0),
    revenue30d:      Number(ordersRow[0]?.revenue ?? 0),
    productsActive:  Number(productsRow[0]?.cnt ?? 0),
    unreadMessages:  Number(messagesRow[0]?.cnt ?? 0),
    recentOrders:    recentOrders as Order[],
  };
}

/* ─── Orders Stats (dashboard) ─── */
export interface OrdersStats {
  totalOrders:     number;
  totalRevenue:    number;
  avgOrderValue:   number;
  ordersToday:     number;
  orders7d:        number;
  orders30d:       number;
  revenue30d:      number;
  byStatus:        Record<string, number>;
  trend7d:         { date: string; count: number; revenue: number }[];
  recentOrders:    Order[];
}

export async function getOrdersStats(): Promise<OrdersStats> {
  const [
    [totalRow],
    [todayRow],
    [week7Row],
    [month30Row],
    statusRows,
    trendRows,
    recentRows,
  ] = await Promise.all([
    db.execute<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) as cnt, COALESCE(SUM(subtotal),0) as rev FROM orders"
    ),
    db.execute<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) as cnt FROM orders WHERE DATE(created_at) = CURDATE()"
    ),
    db.execute<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) as cnt, COALESCE(SUM(subtotal),0) as rev FROM orders WHERE created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)"
    ),
    db.execute<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) as cnt, COALESCE(SUM(subtotal),0) as rev FROM orders WHERE created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)"
    ),
    db.execute<mysql.RowDataPacket[]>(
      "SELECT status, COUNT(*) as cnt FROM orders GROUP BY status"
    ),
    db.execute<mysql.RowDataPacket[]>(
      `SELECT DATE(created_at) as date,
              COUNT(*) as count,
              COALESCE(SUM(subtotal),0) as revenue
       FROM orders
       WHERE created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
       GROUP BY DATE(created_at)
       ORDER BY date ASC`
    ),
    db.query<mysql.RowDataPacket[]>(
      `SELECT id, reference, nom, telephone, zone_livraison, subtotal, total, status, statut_paiement, created_at
       FROM orders ORDER BY created_at DESC LIMIT 8`
    ),
  ]);

  const total    = Number(totalRow[0]?.cnt ?? 0);
  const revenue  = Number(totalRow[0]?.rev ?? 0);

  const byStatus: Record<string, number> = {};
  for (const r of statusRows[0] as mysql.RowDataPacket[]) {
    byStatus[r.status] = Number(r.cnt);
  }

  const trend7d = (trendRows[0] as mysql.RowDataPacket[]).map(r => ({
    date:    String(r.date).slice(0, 10),
    count:   Number(r.count),
    revenue: Number(r.revenue),
  }));

  return {
    totalOrders:   total,
    totalRevenue:  revenue,
    avgOrderValue: total > 0 ? revenue / total : 0,
    ordersToday:   Number(todayRow[0]?.cnt ?? 0),
    orders7d:      Number(week7Row[0]?.cnt ?? 0),
    orders30d:     Number(month30Row[0]?.cnt ?? 0),
    revenue30d:    Number(month30Row[0]?.rev ?? 0),
    byStatus,
    trend7d,
    recentOrders:  recentRows[0] as Order[],
  };
}

/* ─── WhatsApp Messages ─── */
export interface WaMessage {
  id:           number;
  wa_message_id: string;
  from_number:  string;
  to_number:    string;
  contact_name: string;
  direction:    "in" | "out";
  type:         string;
  content:      string;
  media_url:    string;
  status:       string;
  read_at:      string | null;
  created_at:   string;
}

export async function listWaMessages(limit = 100): Promise<WaMessage[]> {
  // Try modern schema first; fall back to legacy schema (body instead of content)
  const modern = `SELECT id, wa_message_id, from_number, to_number, contact_name, direction, type,
                         COALESCE(content, body, '') as content, COALESCE(media_url,'') as media_url,
                         status, read_at, created_at
                  FROM whatsapp_messages ORDER BY created_at DESC LIMIT ${limit}`;
  const legacy = `SELECT id, COALESCE(wa_message_id,'') as wa_message_id, from_number,
                         COALESCE(to_number,'') as to_number, COALESCE(contact_name,'') as contact_name,
                         COALESCE(direction,'in') as direction, COALESCE(type,'text') as type,
                         COALESCE(body,'') as content, '' as media_url, COALESCE(status,'received') as status,
                         read_at, created_at
                  FROM whatsapp_messages ORDER BY created_at DESC LIMIT ${limit}`;

  const [rows] = await db.query<mysql.RowDataPacket[]>(modern)
    .catch(() => db.query<mysql.RowDataPacket[]>(legacy))
    .catch(() => [[] as mysql.RowDataPacket[], [] as mysql.FieldPacket[]]);
  return rows as WaMessage[];
}

export async function markMessagesRead(ids: number[]) {
  if (!ids.length) return;
  await db.query(
    `UPDATE whatsapp_messages SET read_at = NOW() WHERE id IN (${ids.map(() => "?").join(",")})`,
    ids
  );
}

export async function saveIncomingMessage(msg: Omit<WaMessage, "id" | "read_at" | "created_at">) {
  await db.execute(
    `INSERT IGNORE INTO whatsapp_messages
     (wa_message_id, from_number, to_number, contact_name, direction, type, content, media_url, status)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [msg.wa_message_id, msg.from_number, msg.to_number, msg.contact_name,
     msg.direction, msg.type, msg.content, msg.media_url, msg.status]
  );
}

/* ─── Reviews ─── */
export interface Review {
  id:         number;
  product_id: number;
  nom:        string;
  rating:     number;
  comment:    string;
  approved:   boolean;
  created_at: string;
}

export async function listReviews(
  filter: { produit_id?: number; approvedOnly?: boolean } | boolean = false
): Promise<Review[]> {
  const opts = typeof filter === "boolean"
    ? { approvedOnly: filter }
    : filter;
  const conditions: string[] = [];
  const params: (number | boolean)[] = [];
  if (opts.approvedOnly) { conditions.push("r.approved = 1"); }
  if (opts.produit_id)   { conditions.push("r.product_id = ?"); params.push(opts.produit_id); }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT r.*, p.nom as product_nom FROM reviews r
     LEFT JOIN produits p ON r.product_id = p.id
     ${where} ORDER BY r.created_at DESC`,
    params
  );
  return rows.map(r => ({ ...r, approved: Boolean(r.approved) })) as Review[];
}

export async function createReview(data: {
  produit_id: number; nom: string; note: number; commentaire?: string;
}) {
  await db.execute(
    `INSERT INTO reviews (product_id, nom, rating, comment, approved, created_at)
     VALUES (?, ?, ?, ?, 0, NOW())`,
    [data.produit_id, data.nom, data.note, data.commentaire ?? ""]
  );
}

export async function approveReview(id: number, approved: boolean) {
  await db.execute("UPDATE reviews SET approved = ? WHERE id = ?", [approved ? 1 : 0, id]);
}

export async function deleteReview(id: number) {
  await db.execute("DELETE FROM reviews WHERE id = ?", [id]);
}

/* ─── Coupons ─── */
export interface Coupon {
  id:         number;
  code:       string;
  type:       "percent" | "fixed";
  valeur:     number;
  min_order:  number;
  max_uses:   number;
  uses_count: number;
  expires_at: string | null;
  actif:      boolean;
  created_at: string;
}

async function ensureCouponsTable() {
  return runOnce("coupons", () => db.execute(`
    CREATE TABLE IF NOT EXISTS coupons (
      id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      code       VARCHAR(50)  NOT NULL UNIQUE,
      type       ENUM('percent','fixed') NOT NULL DEFAULT 'percent',
      valeur     DECIMAL(10,2) NOT NULL DEFAULT 0,
      min_order  DECIMAL(10,2) NOT NULL DEFAULT 0,
      max_uses   INT UNSIGNED  NOT NULL DEFAULT 0,
      uses_count INT UNSIGNED  NOT NULL DEFAULT 0,
      expires_at DATETIME      NULL,
      actif      TINYINT(1)    NOT NULL DEFAULT 1,
      created_at DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `).then(() => {}));
}

export async function listCoupons(): Promise<Coupon[]> {
  await ensureCouponsTable();
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT id, code, type, valeur, min_order, max_uses, uses_count, expires_at, actif, created_at FROM coupons ORDER BY created_at DESC LIMIT 500"
  );
  return rows.map(r => ({ ...r, actif: Boolean(r.actif) })) as Coupon[];
}

export async function upsertCoupon(c: Omit<Coupon, "id" | "uses_count" | "created_at"> & { id?: number }) {
  if (c.id) {
    await db.execute(
      "UPDATE coupons SET code=?,type=?,valeur=?,min_order=?,max_uses=?,expires_at=?,actif=? WHERE id=?",
      [c.code, c.type, c.valeur, c.min_order, c.max_uses, c.expires_at || null, c.actif ? 1 : 0, c.id]
    );
  } else {
    await db.execute(
      "INSERT INTO coupons (code,type,valeur,min_order,max_uses,expires_at,actif) VALUES (?,?,?,?,?,?,?)",
      [c.code, c.type, c.valeur, c.min_order, c.max_uses, c.expires_at || null, c.actif ? 1 : 0]
    );
  }
}

export async function deleteCoupon(id: number) {
  await db.execute("DELETE FROM coupons WHERE id = ?", [id]);
}

/* ─── Categories (admin) ─── */
export interface AdminCategory {
  id:          number;
  nom:         string;
  description: string;
  nb_produits: number;
}

export async function listAdminCategories(): Promise<AdminCategory[]> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT c.id, c.nom, COALESCE(c.description,'') AS description,
            COUNT(p.id) AS nb_produits
     FROM categories c
     LEFT JOIN produits p ON p.categorie_id = c.id AND p.actif = 1
     GROUP BY c.id
     ORDER BY c.nom ASC`
  );
  return rows.map(r => ({ ...r, nb_produits: Number(r.nb_produits) })) as AdminCategory[];
}

export async function createCategory(nom: string, description: string) {
  const [result] = await db.execute<mysql.ResultSetHeader>(
    "INSERT INTO categories (nom, description) VALUES (?,?)",
    [nom, description]
  );
  return result.insertId;
}

export async function updateCategory(id: number, nom: string, description: string) {
  await db.execute(
    "UPDATE categories SET nom=?, description=? WHERE id=?",
    [nom, description, id]
  );
}

export async function deleteCategory(id: number) {
  await db.execute("DELETE FROM categories WHERE id = ?", [id]);
}

/* ─── Clients (CRM) ─── */
export interface Client {
  id:         number;
  telephone:  string;
  nom:        string;
  email:      string;
  adresse:    string;
  ville:      string;
  tags:       string | null;
  statut:     "normal" | "vip" | "blacklist";
  notes:      string;
  created_at: string;
  updated_at: string;
}

export async function listClients(limit = 50, offset = 0, search = ""): Promise<Client[]> {
  const where = search
    ? "WHERE telephone LIKE ? OR nom LIKE ?"
    : "";
  const params = search ? [`%${search}%`, `%${search}%`, limit, offset] : [limit, offset];
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT * FROM clients ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    params
  );
  return rows as Client[];
}

export async function countClients(search = ""): Promise<number> {
  const where = search ? "WHERE telephone LIKE ? OR nom LIKE ?" : "";
  const params = search ? [`%${search}%`, `%${search}%`] : [];
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT COUNT(*) as cnt FROM clients ${where}`,
    params as mysql.ExecuteValues
  );
  return Number(rows[0]?.cnt ?? 0);
}

export async function getClientByPhone(telephone: string): Promise<Client | null> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT * FROM clients WHERE telephone = ? LIMIT 1",
    [telephone]
  );
  return (rows[0] as Client) ?? null;
}

export async function getClientById(id: number): Promise<Client | null> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT * FROM clients WHERE id = ? LIMIT 1",
    [id]
  );
  return (rows[0] as Client) ?? null;
}

export async function upsertClient(data: Partial<Client> & { telephone: string }) {
  const existing = await getClientByPhone(data.telephone);
  if (existing) {
    const sets: string[] = [];
    const vals: unknown[] = [];
    if (data.nom     !== undefined) { sets.push("nom=?");     vals.push(data.nom); }
    if (data.email   !== undefined) { sets.push("email=?");   vals.push(data.email); }
    if (data.adresse !== undefined) { sets.push("adresse=?"); vals.push(data.adresse); }
    if (data.ville   !== undefined) { sets.push("ville=?");   vals.push(data.ville); }
    if (data.statut  !== undefined) { sets.push("statut=?");  vals.push(data.statut); }
    if (data.notes   !== undefined) { sets.push("notes=?");   vals.push(data.notes); }
    if (data.tags    !== undefined) { sets.push("tags=?");    vals.push(data.tags); }
    if (sets.length) {
      vals.push(existing.id);
      await db.execute(
        `UPDATE clients SET ${sets.join(",")} WHERE id=?`,
        vals as mysql.ExecuteValues
      );
    }
    return existing.id;
  } else {
    const [result] = await db.execute<mysql.ResultSetHeader>(
      "INSERT INTO clients (telephone,nom,email,adresse,ville,statut,notes,tags) VALUES (?,?,?,?,?,?,?,?)",
      [data.telephone, data.nom ?? "", data.email ?? "", data.adresse ?? "",
       data.ville ?? "", data.statut ?? "normal", data.notes ?? "", data.tags ?? null]
    );
    return result.insertId;
  }
}

export async function deleteClient(id: number) {
  await db.execute("DELETE FROM clients WHERE id = ?", [id]);
}

export async function getClientOrders(telephone: string): Promise<Order[]> {
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT id, reference, nom, telephone, zone_livraison, delivery_fee,
            subtotal, total, status, statut_paiement, created_at
     FROM orders WHERE telephone = ? ORDER BY created_at DESC LIMIT 20`,
    [telephone]
  );
  return rows as Order[];
}

export interface ClientStats {
  total_orders:   number;
  total_spent:    number;
  avg_basket:     number;
  last_order_at:  string | null;
}

export async function getClientStats(telephone: string): Promise<ClientStats> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT COUNT(*) as total_orders, COALESCE(SUM(total),0) as total_spent,
     COALESCE(AVG(total),0) as avg_basket, MAX(created_at) as last_order_at
     FROM orders WHERE telephone = ?`,
    [telephone]
  );
  const r = rows[0] ?? {};
  return {
    total_orders:  Number(r.total_orders ?? 0),
    total_spent:   Number(r.total_spent  ?? 0),
    avg_basket:    Number(r.avg_basket   ?? 0),
    last_order_at: r.last_order_at ?? null,
  };
}

export async function getCRMStats() {
  const [newClients] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT COUNT(*) as cnt FROM clients WHERE DATE(created_at) >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)"
  ).catch(() => [[{ cnt: 0 }]] as unknown as [mysql.RowDataPacket[], mysql.FieldPacket[]]);

  const [topClients] = await db.query<mysql.RowDataPacket[]>(
    `SELECT c.id, c.nom, c.telephone, c.statut,
     COUNT(o.id) as total_orders, COALESCE(SUM(o.total),0) as total_spent
     FROM clients c
     LEFT JOIN orders o ON o.telephone = c.telephone
     GROUP BY c.id ORDER BY total_spent DESC LIMIT 10`
  ).catch(() => [[] as mysql.RowDataPacket[], [] as mysql.FieldPacket[]]);

  return {
    newClients30d: Number(newClients[0]?.cnt ?? 0),
    topClients: topClients as unknown as Record<string, unknown>[],
  };
}

export interface ProduitStock {
  produit_id: number; stock: number;
  nom_produit?: string;
}

export async function updateProductStock(produit_id: number, _entrepot_id: number, stock: number) {
  await db.execute(
    `UPDATE produits SET stock_magasin = ? WHERE id = ?`,
    [stock, produit_id]
  );
}

/* ─── Stock dashboard stats ─── */
export async function getStockStats() {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(`
    SELECT
      COUNT(*)                                                                                   AS en_stock,
      SUM(CASE WHEN COALESCE(stock_magasin, 0) = 0 THEN 1 ELSE 0 END)                           AS en_rupture,
      SUM(CASE WHEN COALESCE(stock_magasin, 0) > 0 AND COALESCE(stock_magasin, 0) <= 5 THEN 1 ELSE 0 END) AS stock_faible,
      COALESCE(SUM(prix_unitaire * COALESCE(stock_magasin, 0)), 0)                               AS valeur_totale
    FROM produits
  `);
  const r = rows[0];
  return {
    en_stock:      Number(r.en_stock      ?? 0),
    en_rupture:    Number(r.en_rupture    ?? 0),
    stock_faible:  Number(r.stock_faible  ?? 0),
    valeur_totale: Number(r.valeur_totale ?? 0),
    entrees_jour:  0,
    sorties_jour:  0,
  };
}

/* ─── Stock Boutique (tables dédiées boutique_stock + boutique_mouvements) ─── */
export interface BoutiqueStockItem {
  produit_id:    number;
  variant_id?:   number;   // set when row represents a specific variant
  variant_nom?:  string;   // e.g. "Rouge / M"
  nom:           string;
  reference:     string;
  image_url:     string | null;
  categorie_nom: string;
  prix_unitaire: number;
  remise:        number;
  quantite:      number;
  seuil_alerte:  number;
  valeur:        number;
  entrepot_nom?: string;
}

export interface BoutiqueStats {
  total_produits:  number;
  valeur_boutique: number;
  stock_faible:    number;
  epuises:         number;
}

export interface BoutiqueMouvement {
  id:           number;
  produit_id:   number;
  nom_produit:  string;
  type:         "entree" | "sortie" | "retrait" | "ajustement";
  quantite:     number;
  motif:        string | null;
  ref_commande: string | null;
  admin_id:     number | null;
  admin_nom:    string | null;
  created_at:   string;
}

async function getProduitColsAdmin() {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'produits'`
  );
  const names = new Set(rows.map(r => (r.COLUMN_NAME as string).toLowerCase()));
  return {
    image_url: names.has("image_url"),
    image:     names.has("image"),
    remise:    names.has("remise"),
  };
}

async function ensureBoutiqueStockPopulated(): Promise<void> {
  return runOnce("boutique_stock", async () => {
  // Create table if missing
  await db.execute(`
    CREATE TABLE IF NOT EXISTS boutique_stock (
      id           INT AUTO_INCREMENT PRIMARY KEY,
      produit_id   INT NOT NULL,
      quantite     INT NOT NULL DEFAULT 0,
      seuil_alerte INT NOT NULL DEFAULT 5,
      updated_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_produit (produit_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // If empty, seed from produits.stock_boutique (or 0 for all products)
  const [[cnt]] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT COUNT(*) AS n FROM boutique_stock"
  );
  if (Number((cnt as mysql.RowDataPacket).n ?? 0) === 0) {
    // Try with stock_boutique column first, fall back to 0
    await db.execute(`
      INSERT INTO boutique_stock (produit_id, quantite)
      SELECT id, GREATEST(0, COALESCE(stock_boutique, 0))
      FROM produits
      ON DUPLICATE KEY UPDATE quantite = VALUES(quantite)
    `).catch(() =>
      db.execute(`
        INSERT INTO boutique_stock (produit_id, quantite)
        SELECT id, 0 FROM produits
        ON DUPLICATE KEY UPDATE quantite = quantite
      `)
    );
  } else {
    // Ensure any new products added since last seeding are included
    await db.execute(`
      INSERT IGNORE INTO boutique_stock (produit_id, quantite)
      SELECT id, GREATEST(0, COALESCE(stock_boutique, 0))
      FROM produits
    `).catch(() =>
      db.execute(`
        INSERT IGNORE INTO boutique_stock (produit_id, quantite)
        SELECT id, 0 FROM produits
      `)
    );
  }
  }); // end runOnce
}

export async function getStockBoutiqueStats(): Promise<BoutiqueStats> {
  await ensureBoutiqueStockPopulated();
  const [rows] = await db.execute<mysql.RowDataPacket[]>(`
    SELECT
      (SELECT COUNT(*) FROM produits)                                                        AS total_produits,
      COALESCE(SUM(bs.quantite * p.prix_unitaire), 0)                                      AS valeur_boutique,
      SUM(CASE WHEN bs.quantite > 0 AND bs.quantite <= bs.seuil_alerte THEN 1 ELSE 0 END) AS stock_faible,
      SUM(CASE WHEN bs.quantite = 0 THEN 1 ELSE 0 END)                                     AS epuises
    FROM boutique_stock bs
    JOIN produits p ON p.id = bs.produit_id
  `);
  const r = rows[0] ?? {};
  return {
    total_produits:  Number(r.total_produits  ?? 0),
    valeur_boutique: Number(r.valeur_boutique ?? 0),
    stock_faible:    Number(r.stock_faible    ?? 0),
    epuises:         Number(r.epuises         ?? 0),
  };
}

export async function getStockBoutiqueList(opts: {
  search?: string;
  filter?: "all" | "faible" | "epuise" | "disponible";
  limit?: number;
  offset?: number;
}): Promise<{ items: BoutiqueStockItem[]; total: number }> {
  const { search, filter = "all", limit = 50, offset = 0 } = opts;

  await ensureBoutiqueStockPopulated();
  const cols = await getProduitColsAdmin();
  const imageCol  = cols.image_url ? "p.image_url" : cols.image ? "p.image" : "NULL";
  const remiseCol = cols.remise ? "COALESCE(CAST(p.remise AS DECIMAL(10,2)), 0)" : "0";

  const searchLike = search ? `%${search}%` : null;

  // ── Part 1 : products WITHOUT variants (existing boutique_stock logic) ──────
  const p1Conds: string[] = ["NOT EXISTS (SELECT 1 FROM product_variants pv2 WHERE pv2.produit_id = p.id)"];
  const p1Params: (string | number | null)[] = [];
  if (searchLike) { p1Conds.push("(p.nom LIKE ? OR p.reference LIKE ?)"); p1Params.push(searchLike, searchLike); }
  if (filter === "faible")     p1Conds.push("COALESCE(bs.quantite,0)>0 AND COALESCE(bs.quantite,0)<=COALESCE(bs.seuil_alerte,5) AND p.entrepot_id IS NULL");
  if (filter === "epuise")     p1Conds.push("COALESCE(bs.quantite,0)=0 AND p.entrepot_id IS NULL");
  if (filter === "disponible") p1Conds.push("(COALESCE(bs.quantite,0)>0 OR p.entrepot_id IS NOT NULL)");
  p1Conds.push("(bs.produit_id IS NOT NULL OR p.entrepot_id IS NOT NULL)");

  const [rows1] = await db.query<mysql.RowDataPacket[]>(
    `SELECT COALESCE(bs.produit_id, p.id) AS produit_id,
            NULL AS variant_id, NULL AS variant_nom,
            p.nom, p.reference,
            ${imageCol} AS image_url, ${remiseCol} AS remise, p.prix_unitaire,
            COALESCE(c.nom,'') AS categorie_nom,
            CASE WHEN p.entrepot_id IS NOT NULL THEN 999 ELSE COALESCE(bs.quantite,0) END AS quantite,
            COALESCE(bs.seuil_alerte,5) AS seuil_alerte,
            e.nom AS entrepot_nom
     FROM produits p
     LEFT JOIN boutique_stock bs ON bs.produit_id = p.id
     LEFT JOIN categories c ON c.id = p.categorie_id
     LEFT JOIN entrepots e ON e.id = p.entrepot_id
     WHERE ${p1Conds.join(" AND ")}`,
    p1Params
  );

  // ── Part 2 : products WITH variants (one row per variant) ──────────────────
  const p2Conds: string[] = [];
  const p2Params: (string | number | null)[] = [];
  if (searchLike) { p2Conds.push("(p.nom LIKE ? OR pv.nom LIKE ? OR p.reference LIKE ?)"); p2Params.push(searchLike, searchLike, searchLike); }
  if (filter === "disponible") p2Conds.push("pv.stock_boutique > 0");
  if (filter === "epuise")     p2Conds.push("pv.stock_boutique = 0");
  if (filter === "faible")     p2Conds.push("pv.stock_boutique > 0 AND pv.stock_boutique <= 5");
  // "all" → no extra condition

  let rows2: mysql.RowDataPacket[] = [];
  try {
    [rows2] = await db.query<mysql.RowDataPacket[]>(
      `SELECT pv.produit_id,
              pv.id AS variant_id, pv.nom AS variant_nom,
              CONCAT(p.nom, ' — ', pv.nom) AS nom,
              COALESCE(NULLIF(pv.reference_sku,''), p.reference) AS reference,
              COALESCE(NULLIF(pv.image_url,''), ${imageCol}) AS image_url,
              COALESCE(NULLIF(pv.remise,0), 0) AS remise,
              CASE WHEN pv.prix > 0 THEN pv.prix ELSE p.prix_unitaire END AS prix_unitaire,
              COALESCE(c.nom,'') AS categorie_nom,
              pv.stock_boutique AS quantite,
              5 AS seuil_alerte
       FROM product_variants pv
       JOIN produits p ON p.id = pv.produit_id
       LEFT JOIN categories c ON c.id = p.categorie_id
       ${p2Conds.length ? "WHERE " + p2Conds.join(" AND ") : ""}`,
      p2Params
    );
  } catch (err: unknown) {
    // product_variants table may not exist yet — treat as empty
    if ((err as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw err;
  }

  // ── Merge, sort, paginate in Node ─────────────────────────────────────────
  const mapRow = (r: mysql.RowDataPacket): BoutiqueStockItem => ({
    produit_id:    Number(r.produit_id),
    variant_id:    r.variant_id != null ? Number(r.variant_id) : undefined,
    variant_nom:   r.variant_nom ?? undefined,
    nom:           String(r.nom),
    reference:     String(r.reference ?? ""),
    image_url:     r.image_url ?? null,
    categorie_nom: String(r.categorie_nom ?? ""),
    prix_unitaire: Number(r.prix_unitaire),
    remise:        Number(r.remise ?? 0),
    quantite:      Number(r.quantite),
    seuil_alerte:  Number(r.seuil_alerte),
    valeur:        Number(r.quantite) * Number(r.prix_unitaire),
    entrepot_nom:  r.entrepot_nom ?? undefined,
  });

  const all = [
    ...rows1.map(mapRow),
    ...rows2.map(mapRow),
  ].sort((a, b) => a.nom.localeCompare(b.nom, "fr"));

  return {
    items: all.slice(offset, offset + limit),
    total: all.length,
  };
}

export async function createBoutiqueMouvement(data: {
  produit_id:    number;
  type:          "entree" | "sortie" | "retrait" | "ajustement";
  quantite:      number;
  motif?:        string;
  ref_commande?: string;
  admin_id?:     number;
}): Promise<void> {
  await db.execute(
    `INSERT INTO boutique_mouvements (produit_id, type, quantite, motif, ref_commande, admin_id)
     VALUES (?,?,?,?,?,?)`,
    [data.produit_id, data.type, Math.abs(data.quantite),
     data.motif ?? null, data.ref_commande ?? null, data.admin_id ?? null]
  );
  const delta = data.type === "entree" ? Math.abs(data.quantite) : -Math.abs(data.quantite);
  await db.execute(
    `UPDATE boutique_stock SET quantite = GREATEST(0, quantite + ?), updated_at = NOW() WHERE produit_id = ?`,
    [delta, data.produit_id]
  );
  try {
    await db.execute(
      `UPDATE produits p JOIN boutique_stock bs ON bs.produit_id = p.id SET p.stock_boutique = bs.quantite WHERE p.id = ?`,
      [data.produit_id]
    );
  } catch { /* stock_boutique column may not exist */ }
}

export async function getRecentBoutiqueMovements(limit = 30): Promise<BoutiqueMouvement[]> {
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT bm.*, p.nom AS nom_produit,
            COALESCE(au.nom, u.nom) AS admin_nom
     FROM boutique_mouvements bm
     JOIN produits p ON p.id = bm.produit_id
     LEFT JOIN admin_users au ON au.id = bm.admin_id
     LEFT JOIN utilisateurs u ON u.id = bm.admin_id
     ORDER BY bm.created_at DESC
     LIMIT ${Number(limit)}`
  );
  return rows as BoutiqueMouvement[];
}

/* ─── Ventes : Factures ─── */
export interface FactureItem {
  nom:          string;
  reference:    string;
  qty:          number;
  prix:         number;
  total:        number;
  produit_id?:  number;
  variant_id?:  number;
  entrepot_nom?: string;
}

export interface FacturePaiement {
  id:            number;
  facture_id:    number;
  montant:       number;
  mode_paiement: string | null;
  vendeur:       string | null;
  created_at:    string;
}

export interface Facture {
  id:                number;
  reference:         string;
  client_nom:        string;
  client_tel:        string | null;
  client_email:      string | null;
  items:             string;
  sous_total:        number;
  remise:            number;
  total:             number;
  avec_livraison:    number;          // 0 | 1
  adresse_livraison: string | null;
  contact_livraison: string | null;
  lien_localisation: string | null;
  mode_paiement:     string | null;
  statut_paiement:   string | null;
  montant_acompte:   number | null;
  date_echeance?:    string | null;
  statut:            "brouillon" | "valide" | "paye" | "annule";
  note:              string | null;
  source:            string | null;
  order_id:          number | null;
  order_status?:     string | null;
  coupon_remise?:    number;
  admin_id:          number | null;
  vendeur:           string | null;
  created_at:        string;
  updated_at:        string;
  paiements?:        FacturePaiement[];
}

export async function listFactures(opts: { limit?: number; offset?: number; search?: string; statut?: string } = {}): Promise<{ items: Facture[]; total: number }> {
  const { limit = 50, offset = 0, search, statut } = opts;
  const conditions: string[] = [];
  const params: (string | number | boolean | null | Buffer)[] = [];
  if (search) { conditions.push("(client_nom LIKE ? OR reference LIKE ?)"); params.push(`%${search}%`, `%${search}%`); }
  if (statut) { conditions.push("statut = ?"); params.push(statut); }
  conditions.push("(f.source IS NULL OR f.source != 'site_order' OR _so.id IS NOT NULL)");
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT f.*, COALESCE(_so.coupon_remise, 0) AS coupon_remise, _so.status AS order_status,
            CASE WHEN f.source = 'site_order' AND f.admin_id IS NULL THEN 'Site web' ELSE COALESCE(au.nom, util.nom) END AS vendeur
     FROM factures f
     LEFT JOIN orders _so ON _so.id = f.order_id AND _so.status IN ('confirmed','shipped','delivered')
     LEFT JOIN admin_users au ON au.id = f.admin_id
     LEFT JOIN utilisateurs util ON util.id = f.admin_id
     ${where} ORDER BY f.created_at DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`, params
  );
  const [cnt] = await db.query<mysql.RowDataPacket[]>(
    `SELECT COUNT(*) AS cnt FROM factures f LEFT JOIN orders _so ON _so.id = f.order_id AND _so.status IN ('confirmed','shipped','delivered') ${where}`, params
  );
  return { items: rows as Facture[], total: Number(cnt[0]?.cnt ?? 0) };
}

export async function ensureFacturePaiementsTable() {
  return runOnce("facture_paiements", () => db.execute(`
    CREATE TABLE IF NOT EXISTS facture_paiements (
      id            INT AUTO_INCREMENT PRIMARY KEY,
      facture_id    INT NOT NULL,
      montant       DECIMAL(12,2) NOT NULL,
      mode_paiement VARCHAR(50) NULL,
      admin_id      INT NULL,
      created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_fp_facture (facture_id)
    )
  `).then(() => {}));
}

async function createFacturePaiement(data: {
  facture_id:     number;
  montant:        number;
  mode_paiement?: string | null;
  admin_id?:      number | null;
}) {
  await ensureFacturePaiementsTable();
  await db.execute(
    `INSERT INTO facture_paiements (facture_id, montant, mode_paiement, admin_id) VALUES (?,?,?,?)`,
    [data.facture_id, data.montant, data.mode_paiement ?? null, data.admin_id ?? null]
  );
}

export async function getFacturePaiements(facture_id: number): Promise<FacturePaiement[]> {
  await ensureFacturePaiementsTable();
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT fp.*, COALESCE(au.nom, util.nom) AS vendeur
     FROM facture_paiements fp
     LEFT JOIN admin_users au ON au.id = fp.admin_id
     LEFT JOIN utilisateurs util ON util.id = fp.admin_id
     WHERE fp.facture_id = ? ORDER BY fp.created_at ASC`,
    [facture_id]
  );
  return rows as FacturePaiement[];
}

export async function getFactureById(id: number): Promise<Facture | null> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT f.*, COALESCE(o.coupon_remise, 0) AS coupon_remise,
            CASE WHEN f.source = 'site_order' AND f.admin_id IS NULL THEN 'Site web' ELSE COALESCE(au.nom, util.nom) END AS vendeur
     FROM factures f
     LEFT JOIN orders o ON o.id = f.order_id
     LEFT JOIN admin_users au ON au.id = f.admin_id
     LEFT JOIN utilisateurs util ON util.id = f.admin_id
     WHERE f.id = ? LIMIT 1`,
    [id]
  );
  if (!rows[0]) return null;
  const facture = rows[0] as Facture;
  facture.paiements = await getFacturePaiements(id);

  // Enrich items with entrepot_nom
  try {
    const items: FactureItem[] = typeof facture.items === "string"
      ? JSON.parse(facture.items)
      : (facture.items ?? []);
    const produitIds = items.map(i => Number(i.produit_id)).filter(Boolean);
    if (produitIds.length > 0) {
      const placeholders = produitIds.map(() => "?").join(",");
      const [eRows] = await db.query<mysql.RowDataPacket[]>(
        `SELECT p.id, e.nom AS entrepot_nom
         FROM produits p JOIN entrepots e ON e.id = p.entrepot_id
         WHERE p.id IN (${placeholders})`,
        produitIds
      );
      const eMap = new Map<number, string>();
      for (const r of eRows as mysql.RowDataPacket[]) eMap.set(Number(r.id), r.entrepot_nom as string);
      facture.items = items.map(item => ({
        ...item,
        entrepot_nom: item.produit_id ? eMap.get(item.produit_id) : undefined,
      })) as unknown as typeof facture.items;
    }
  } catch { /* non-fatal */ }

  return facture;
}

// Purchase history of a boutique client: invoices carrying the client's phone number, plus
// those attributed to the client by the balance rule (see FACTURE_CLIENT_JOINS_SQL).
export async function getBoutiqueClientFactures(client: Pick<BoutiqueClient, "id" | "telephone">): Promise<Facture[]> {
  const key = phoneKey(client.telephone);
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT f.*, CASE WHEN f.source = 'site_order' AND f.admin_id IS NULL THEN 'Site web' ELSE COALESCE(au.nom, util.nom) END AS vendeur
     FROM factures f
     LEFT JOIN admin_users au ON au.id = f.admin_id
     LEFT JOIN utilisateurs util ON util.id = f.admin_id
     ${FACTURE_CLIENT_JOINS_SQL}
     WHERE ${FACTURE_CLIENT_ID_SQL} = ? OR (? <> '' AND ${F_PHONE_SQL} = ?)
     ORDER BY f.created_at DESC LIMIT 50`,
    [client.id, key.length === 8 ? key : "", key]
  );
  return rows as Facture[];
}

function generateVenteRef(prefix: string): string {
  const now  = new Date();
  const date = now.toISOString().slice(2, 10).replace(/-/g, "");
  const seq  = String(Math.floor(1000 + Math.random() * 9000));
  return `${prefix}${date}${seq}`;
}

export async function createFacture(data: {
  client_nom: string; client_tel?: string; client_email?: string;
  items: FactureItem[]; sous_total: number; remise?: number; total: number;
  statut?: Facture["statut"]; note?: string; admin_id?: number;
}): Promise<number> {
  const reference = generateVenteRef("FV");
  const [result] = await db.execute<mysql.ResultSetHeader>(
    `INSERT INTO factures (reference, client_nom, client_tel, client_email, items, sous_total, remise, total, statut, note, admin_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [reference, data.client_nom, data.client_tel ?? null, data.client_email ?? null,
     JSON.stringify(data.items), data.sous_total, data.remise ?? 0, data.total,
     data.statut ?? "brouillon", data.note ?? null, data.admin_id ?? null]
  );
  // Sync to boutique_clients if client has a name and phone
  if (data.client_nom?.trim() && data.client_tel?.trim()) {
    await syncBoutiqueClient(data.client_nom, data.client_tel, data.client_email).catch(() => {});
  }
  return result.insertId;
}

export async function createVenteWithStock(data: {
  client_nom:         string;
  client_tel?:        string;
  avec_livraison?:    boolean;
  adresse_livraison?: string;
  contact_livraison?: string;
  lien_localisation?: string;
  mode_paiement?:     string;
  statut_paiement?:   string;
  montant_acompte?:   number;
  date_echeance?:     string | null;
  sous_total:         number;
  remise?:            number;
  total:              number;
  note?:              string;
  admin_id?:          number;
  items: Array<{ produit_id: number; variant_id?: number; nom: string; reference: string; qty: number; prix: number; total: number }>;
}): Promise<{ id: number; reference: string }> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    // 1. Verify boutique stock for each item (skip external/entrepôt products)
    for (const item of data.items) {
      if (item.variant_id) {
        // Variant product: check product_variants.stock_boutique
        const [[vRow]] = await conn.execute<mysql.RowDataPacket[]>(
          "SELECT stock_boutique FROM product_variants WHERE id = ? LIMIT 1", [item.variant_id]
        );
        const dispo = Number(vRow?.stock_boutique ?? 0);
        if (dispo < item.qty) {
          throw new Error(`Stock boutique insuffisant pour "${item.nom}" (dispo: ${dispo}, demandé: ${item.qty})`);
        }
      } else {
        const [[prod]] = await conn.execute<mysql.RowDataPacket[]>(
          "SELECT entrepot_id FROM produits WHERE id = ? LIMIT 1", [item.produit_id]
        );
        if (prod?.entrepot_id) continue; // external product — no boutique stock check
        const [rows] = await conn.execute<mysql.RowDataPacket[]>(
          "SELECT quantite FROM boutique_stock WHERE produit_id = ? LIMIT 1", [item.produit_id]
        );
        const dispo = Number(rows[0]?.quantite ?? 0);
        if (dispo < item.qty) {
          throw new Error(`Stock insuffisant pour "${item.nom}" (dispo: ${dispo}, demandé: ${item.qty})`);
        }
      }
    }

    // 2. Insert facture
    const reference = generateVenteRef("VT");
    data.client_nom = data.client_nom.trim().toUpperCase();
    const [result] = await conn.execute<mysql.ResultSetHeader>(
      `INSERT INTO factures
         (reference, client_nom, client_tel, items,
          sous_total, remise, total,
          avec_livraison, adresse_livraison, contact_livraison, lien_localisation,
          mode_paiement, statut_paiement, montant_acompte, date_echeance,
          statut, note, admin_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        reference, data.client_nom, data.client_tel ?? null,
        JSON.stringify(data.items),
        data.sous_total, data.remise ?? 0, data.total,
        data.avec_livraison ? 1 : 0,
        data.adresse_livraison ?? null, data.contact_livraison ?? null, data.lien_localisation ?? null,
        data.mode_paiement ?? null, data.statut_paiement ?? null, data.montant_acompte ?? null,
        data.date_echeance ?? null,
        "valide", data.note ?? null, data.admin_id ?? null,
      ]
    );
    const factureId = result.insertId;

    // 3. Decrement boutique stock + log mouvements (skip external/entrepôt products)
    for (const item of data.items) {
      if (item.variant_id) {
        // Variant product: decrement product_variants.stock_boutique
        await conn.execute(
          "UPDATE product_variants SET stock_boutique = GREATEST(0, stock_boutique - ?) WHERE id = ?",
          [item.qty, item.variant_id]
        );
      } else {
        const [[p]] = await conn.execute<mysql.RowDataPacket[]>(
          "SELECT entrepot_id FROM produits WHERE id = ? LIMIT 1", [item.produit_id]
        );
        if (!p?.entrepot_id) {
          // Regular product: decrement boutique_stock
          await conn.execute(
            "UPDATE boutique_stock SET quantite = GREATEST(0, quantite - ?), updated_at = NOW() WHERE produit_id = ?",
            [item.qty, item.produit_id]
          );
          // Sync produits.stock_boutique (ignore if column missing)
          try { await conn.execute(
            `UPDATE produits p JOIN boutique_stock bs ON bs.produit_id = p.id
             SET p.stock_boutique = bs.quantite WHERE p.id = ?`,
            [item.produit_id]
          ); } catch { /* ignore */ }
        }
      }
      await conn.execute(
        `INSERT INTO boutique_mouvements (produit_id, type, quantite, motif, ref_commande, admin_id)
         VALUES (?,?,?,?,?,?)`,
        [item.produit_id, "sortie", item.qty, "Vente", reference, data.admin_id ?? null]
      );
    }

    // 4. If delivery, create livraison entry
    if (data.avec_livraison) {
      const livRef = generateVenteRef("LV");
      await conn.execute(
        `INSERT INTO livraisons_ventes
           (reference, facture_id, client_nom, client_tel, adresse, contact_livraison, lien_localisation, statut)
         VALUES (?,?,?,?,?,?,?,?)`,
        [
          livRef, factureId, data.client_nom, data.client_tel ?? null,
          data.adresse_livraison ?? null, data.contact_livraison ?? null,
          data.lien_localisation ?? null, "en_attente",
        ]
      );
    }

    await conn.commit();

    // Sync client to boutique_clients after successful sale
    if (data.client_nom?.trim() && data.client_tel?.trim()) {
      await syncBoutiqueClient(data.client_nom, data.client_tel).catch(() => {});
    }

    // Insert payment history entry for initial payment
    if (data.statut_paiement && data.statut_paiement !== "non_paye") {
      const montantInitial = data.statut_paiement === "acompte"
        ? (data.montant_acompte ?? 0)
        : data.total;
      if (montantInitial > 0) {
        await createFacturePaiement({
          facture_id:    factureId,
          montant:       montantInitial,
          mode_paiement: data.mode_paiement ?? null,
          admin_id:      data.admin_id ?? null,
        }).catch(() => {});
      }
    }

    // Auto-create finance entry for paid/partial sales (skip if delivery pending — entry created on delivery confirmation)
    if (!data.avec_livraison && data.statut_paiement && data.statut_paiement !== "non_paye") {
      const brut = data.statut_paiement === "acompte"
        ? (data.montant_acompte ?? 0)
        : data.total;

      // Deduct entrepôt cost so only the margin hits the cash register
      let coutEntrepot = 0;
      try {
        const produitIds = data.items.map(i => i.produit_id);
        const placeholders = produitIds.map(() => "?").join(",");
        const [eRows] = await db.query<mysql.RowDataPacket[]>(
          `SELECT id, prix_entrepot FROM produits WHERE id IN (${placeholders}) AND entrepot_id IS NOT NULL AND prix_entrepot IS NOT NULL`,
          produitIds
        );
        const eMap = new Map<number, number>();
        for (const r of eRows as mysql.RowDataPacket[]) eMap.set(Number(r.id), Number(r.prix_entrepot));
        for (const item of data.items) {
          const pe = eMap.get(item.produit_id);
          if (pe != null) coutEntrepot += pe * item.qty;
        }
      } catch { /* non-fatal — proceed with full amount */ }

      const montantFinance = Math.max(0, brut - coutEntrepot);
      if (montantFinance > 0) {
        await createFinanceEntry({
          type:          "vente",
          mode_paiement: data.mode_paiement ?? "especes",
          categorie:     "Vente boutique",
          description:   `Vente ${reference} – ${data.client_nom.trim()}${coutEntrepot > 0 ? ` (marge nette, coût entrepôt ${coutEntrepot} FCFA déduit)` : ""}`,
          montant:       montantFinance,
          date_entree:   new Date().toISOString().slice(0, 10),
        }).catch(() => {});
      }
    }

    invalidateVentesStats();
    return { id: factureId, reference };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function updateFactureStatut(id: number, statut: Facture["statut"]) {
  await db.execute("UPDATE factures SET statut = ? WHERE id = ?", [statut, id]);
  invalidateVentesStats();
}

export async function updateFacture(id: number, data: {
  statut?:            Facture["statut"];
  statut_paiement?:   string;
  mode_paiement?:     string;
  montant_acompte?:   number | null;
  montant_paiement?:  number;
  admin_id?:          number | null;
}) {
  const sets: string[] = [];
  const params: (string | number | null)[] = [];
  if (data.statut !== undefined)            { sets.push("statut = ?");            params.push(data.statut); }
  if (data.statut_paiement !== undefined)   { sets.push("statut_paiement = ?");   params.push(data.statut_paiement); }
  if (data.mode_paiement !== undefined)     { sets.push("mode_paiement = ?");     params.push(data.mode_paiement); }
  if (data.montant_acompte !== undefined)   { sets.push("montant_acompte = ?");   params.push(data.montant_acompte); }
  if (sets.length > 0) {
    params.push(id);
    await db.execute(`UPDATE factures SET ${sets.join(", ")} WHERE id = ?`, params);
  }
  if (data.montant_paiement && data.montant_paiement > 0) {
    await createFacturePaiement({
      facture_id:    id,
      montant:       data.montant_paiement,
      mode_paiement: data.mode_paiement ?? null,
      admin_id:      data.admin_id ?? null,
    }).catch(() => {});
    // Record in finance_entries so solde_jour reflects the payment
    let factureRow: mysql.RowDataPacket | undefined;
    try {
      const [[f]] = await db.execute<mysql.RowDataPacket[]>(
        "SELECT reference, client_nom FROM factures WHERE id = ? LIMIT 1", [id]
      );
      factureRow = f;
    } catch (err) {
      console.error("[updateFacture/select]", err);
    }
    if (factureRow) {
      try {
        await createFinanceEntry({
          type:          "vente",
          mode_paiement: data.mode_paiement ?? "especes",
          categorie:     "Vente boutique",
          description:   `Paiement ${factureRow.reference} – ${factureRow.client_nom}`,
          montant:       data.montant_paiement,
          date_entree:   new Date().toISOString().slice(0, 10),
        });
      } catch (err) {
        console.error("[updateFacture/createFinanceEntry]", err);
      }
    }
  }
  invalidateVentesStats();
}

export async function deleteFacture(id: number) {
  const [[row]] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT reference, items FROM factures WHERE id = ?", [id]
  );
  const ref   = (row as mysql.RowDataPacket)?.reference as string | undefined;
  const items = (() => {
    try {
      const raw = (row as mysql.RowDataPacket)?.items;
      return Array.isArray(raw) ? raw : JSON.parse(raw ?? "[]");
    } catch { return []; }
  })() as Array<{ produit_id?: number; qty?: number; nom?: string }>;

  await Promise.all([
    db.execute("DELETE FROM factures WHERE id = ?", [id]),
    db.execute("DELETE FROM livraisons_ventes WHERE facture_id = ?", [id]).catch(() => {}),
  ]);

  // Restore boutique stock for each item
  for (const item of items) {
    if (!item.produit_id || !item.qty) continue;
    await db.execute(
      "UPDATE boutique_stock SET quantite = quantite + ?, updated_at = NOW() WHERE produit_id = ?",
      [item.qty, item.produit_id]
    ).catch(() => {});
    await db.execute(
      `INSERT INTO boutique_mouvements (produit_id, type, quantite, motif, ref_commande)
       VALUES (?, 'entree', ?, 'Annulation vente', ?)`,
      [item.produit_id, item.qty, ref ?? null]
    ).catch(() => {});
    await db.execute(
      `UPDATE produits p JOIN boutique_stock bs ON bs.produit_id = p.id
       SET p.stock_boutique = bs.quantite WHERE p.id = ?`,
      [item.produit_id]
    ).catch(() => {});
  }

  if (ref) {
    await db.execute(
      "DELETE FROM finance_entries WHERE CONVERT(description USING utf8mb4) COLLATE utf8mb4_unicode_ci LIKE ?",
      [`%${ref}%`]
    ).catch(() => {});
  }
  // Catch entries created by livraison confirmation — description uses facture ID, not reference
  await db.execute(
    "DELETE FROM finance_entries WHERE CONVERT(description USING utf8mb4) COLLATE utf8mb4_unicode_ci LIKE ?",
    [`%facture #${id}%`]
  ).catch(() => {});
  invalidateVentesStats();
}

/* ─── Ventes : Devis ─── */
export interface Devis {
  id:           number;
  reference:    string;
  client_nom:   string;
  client_tel:   string | null;
  client_email: string | null;
  items:        string;
  sous_total:   number;
  remise:       number;
  total:        number;
  statut:       "brouillon" | "envoye" | "accepte" | "refuse" | "expire";
  valide_jusqu: string | null;
  note:         string | null;
  admin_id:     number | null;
  created_at:   string;
  updated_at:   string;
}

export async function listDevis(opts: { limit?: number; offset?: number; search?: string; statut?: string } = {}): Promise<{ items: Devis[]; total: number }> {
  const { limit = 50, offset = 0, search, statut } = opts;
  const conditions: string[] = [];
  const params: (string | number | boolean | null | Buffer)[] = [];
  if (search) { conditions.push("(client_nom LIKE ? OR reference LIKE ?)"); params.push(`%${search}%`, `%${search}%`); }
  if (statut) { conditions.push("statut = ?"); params.push(statut); }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT id, reference, client_nom, client_tel, client_email, items,
            sous_total, remise, total, statut, valide_jusqu, note, admin_id, created_at, updated_at
     FROM devis ${where} ORDER BY created_at DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`, params
  );
  const [cnt] = await db.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS cnt FROM devis ${where}`, params);
  return { items: rows as Devis[], total: Number(cnt[0]?.cnt ?? 0) };
}

export async function createDevis(data: {
  client_nom: string; client_tel?: string; client_email?: string;
  items: FactureItem[]; sous_total: number; remise?: number; total: number;
  statut?: Devis["statut"]; valide_jusqu?: string; note?: string; admin_id?: number;
}): Promise<number> {
  const reference = generateVenteRef("DV");
  const [result] = await db.execute<mysql.ResultSetHeader>(
    `INSERT INTO devis (reference, client_nom, client_tel, client_email, items, sous_total, remise, total, statut, valide_jusqu, note, admin_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [reference, data.client_nom, data.client_tel ?? null, data.client_email ?? null,
     JSON.stringify(data.items), data.sous_total, data.remise ?? 0, data.total,
     data.statut ?? "brouillon", data.valide_jusqu ?? null, data.note ?? null, data.admin_id ?? null]
  );
  return result.insertId;
}

/* ─── Paiements échelonnés ─── */

export interface PaymentPlan {
  id:              number;
  order_id:        number;
  nb_tranches:     number;
  montant_total:   number;
  montant_tranche: number;
  statut:          "en_cours" | "solde" | "annule";
  created_at:      string;
  reference?:      string;
  nom?:            string;
}

export interface PaymentTranche {
  id:            number;
  plan_id:       number;
  numero:        number;
  montant:       number;
  date_echeance: string;
  date_paiement: string | null;
  statut:        "en_attente" | "payee" | "en_retard";
  note:          string | null;
}

export async function createPaymentPlan(data: {
  order_id:      number;
  nb_tranches:   number;
  montant_total: number;
}): Promise<number> {
  const mt = Math.round((data.montant_total / data.nb_tranches) * 100) / 100;
  const [result] = await db.execute<mysql.ResultSetHeader>(
    `INSERT INTO payment_plans (order_id, nb_tranches, montant_total, montant_tranche) VALUES (?,?,?,?)`,
    [data.order_id, data.nb_tranches, data.montant_total, mt]
  );
  const planId = result.insertId;
  for (let i = 1; i <= data.nb_tranches; i++) {
    const d = new Date();
    d.setDate(d.getDate() + (i - 1) * 7);
    await db.execute(
      `INSERT INTO payment_tranches (plan_id, numero, montant, date_echeance) VALUES (?,?,?,?)`,
      [planId, i, mt, d.toISOString().split("T")[0]]
    );
  }
  return planId;
}

export async function listPaymentPlans(): Promise<PaymentPlan[]> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT pp.*, o.reference, o.nom
     FROM payment_plans pp JOIN orders o ON o.id = pp.order_id
     ORDER BY pp.created_at DESC`
  );
  return rows as PaymentPlan[];
}

export async function getPaymentPlanByOrderId(
  orderId: number
): Promise<(PaymentPlan & { tranches: PaymentTranche[] }) | null> {
  const [planRows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT pp.*, o.reference, o.nom FROM payment_plans pp
     JOIN orders o ON o.id = pp.order_id WHERE pp.order_id = ? LIMIT 1`,
    [orderId]
  );
  if (!planRows.length) return null;
  const plan = planRows[0] as PaymentPlan;
  const [tranches] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT * FROM payment_tranches WHERE plan_id = ? ORDER BY numero`, [plan.id]
  );
  return { ...plan, tranches: tranches as PaymentTranche[] };
}

export async function markTranchePaid(trancheId: number, note?: string, mode_paiement?: string): Promise<void> {
  await db.execute(
    `UPDATE payment_tranches SET statut='payee', date_paiement=NOW(), note=?, mode_paiement=? WHERE id=?`,
    [note ?? null, mode_paiement ?? null, trancheId]
  );
  const [tRow] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT plan_id FROM payment_tranches WHERE id=? LIMIT 1`, [trancheId]
  );
  const planId = tRow[0]?.plan_id;
  if (!planId) return;
  const [rem] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT COUNT(*) AS cnt FROM payment_tranches WHERE plan_id=? AND statut!='payee'`, [planId]
  );
  if (Number(rem[0]?.cnt) === 0) {
    await db.execute(`UPDATE payment_plans SET statut='solde' WHERE id=?`, [planId]);
    const [pRow] = await db.execute<mysql.RowDataPacket[]>(
      `SELECT order_id FROM payment_plans WHERE id=? LIMIT 1`, [planId]
    );
    if (pRow[0]?.order_id) {
      // Use 'confirmed' (valid ENUM value)
      await db.execute(`UPDATE orders SET status='confirmed' WHERE id=?`, [pRow[0].order_id]);
      await addOrderEvent(pRow[0].order_id as number, "confirmed", "Paiement échelonné soldé — commande confirmée");
    }
  }
}

export async function markTrancheUnpaid(trancheId: number): Promise<void> {
  await db.execute(
    `UPDATE payment_tranches SET statut='en_attente', date_paiement=NULL, note=NULL WHERE id=?`,
    [trancheId]
  );
  const [tRow] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT plan_id FROM payment_tranches WHERE id=? LIMIT 1`, [trancheId]
  );
  if (tRow[0]?.plan_id) {
    await db.execute(
      `UPDATE payment_plans SET statut='en_cours' WHERE id=? AND statut='solde'`,
      [tRow[0].plan_id]
    );
  }
}

export async function cancelPaymentPlan(planId: number): Promise<void> {
  await db.execute(`UPDATE payment_plans SET statut='annule' WHERE id=?`, [planId]);
  const [pRow] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT order_id FROM payment_plans WHERE id=? LIMIT 1`, [planId]
  );
  if (pRow[0]?.order_id) {
    await db.execute(`UPDATE orders SET status='annulée' WHERE id=?`, [pRow[0].order_id]);
  }
}

export async function updateDevisStatut(id: number, statut: Devis["statut"]) {
  await db.execute("UPDATE devis SET statut = ? WHERE id = ?", [statut, id]);
}

export async function deleteDevis(id: number) {
  await db.execute("DELETE FROM devis WHERE id = ?", [id]);
}

/* ─── Ventes : Livraisons ─── */
export interface Livraison {
  id:          number;
  reference:   string;
  facture_id:  number | null;
  client_nom:  string;
  client_tel:  string | null;
  adresse:     string | null;
  statut:      "en_attente" | "en_cours" | "livre" | "echoue";
  livreur:     string | null;
  note:        string | null;
  livree_le:   string | null;
  created_at:  string;
  updated_at:  string;
}

export async function listLivraisons(opts: { limit?: number; offset?: number; search?: string; statut?: string } = {}): Promise<{ items: Livraison[]; total: number }> {
  const { limit = 50, offset = 0, search, statut } = opts;
  const conditions: string[] = [];
  const params: (string | number | boolean | null | Buffer)[] = [];
  if (search) { conditions.push("(client_nom LIKE ? OR reference LIKE ?)"); params.push(`%${search}%`, `%${search}%`); }
  if (statut) { conditions.push("statut = ?"); params.push(statut); }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT id, reference, facture_id, client_nom, client_tel, adresse,
            contact_livraison, lien_localisation, statut, livreur,
            montant_livraison, order_id, livree_le, created_at, updated_at
     FROM livraisons_ventes ${where} ORDER BY created_at DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`, params
  );
  const [cnt] = await db.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS cnt FROM livraisons_ventes ${where}`, params);
  return { items: rows as Livraison[], total: Number(cnt[0]?.cnt ?? 0) };
}

export async function updateLivraisonStatut(id: number, statut: Livraison["statut"]) {
  await db.execute("UPDATE livraisons_ventes SET statut = ? WHERE id = ?", [statut, id]);
}

export async function deleteLivraison(id: number) {
  await db.execute("DELETE FROM livraisons_ventes WHERE id = ?", [id]);
}

// ─── Finance ───────────────────────────────────────────────────────────────────

export interface FinanceEntry {
  id:                  number;
  reference:           string;
  type:                "caisse" | "depense" | "rentree" | "vente" | "transfert";
  mode_paiement:       "especes" | "moov_money" | "tmoney" | "virement_bancaire" | null;
  compte_destination:  "especes" | "moov_money" | "tmoney" | "virement_bancaire" | null;
  categorie:           string | null;
  description:         string | null;
  montant:             number;
  date_entree:         string;
  admin_id:            number | null;
  admin_nom:           string | null;
  created_at:          string;
  updated_at:          string;
}

export interface FinanceStats {
  total_recettes:   number;
  total_depenses:   number;
  solde_net:        number;
  especes:          number;
  moov_money:       number;
  virement_bancaire: number;
  mix_by_yas:       number;
}

export async function listFinanceEntries(opts: {
  type?:   string;
  search?: string;
  limit?:  number;
  offset?: number;
} = {}): Promise<{ items: FinanceEntry[]; total: number }> {
  const { limit = 50, offset = 0, type, search } = opts;
  await financeEntrieCols(); // ensure columns exist
  const conditions: string[] = ["f.type != 'vente'"]; // never show auto-generated vente entries
  const params: (string | number | boolean | null | Buffer)[] = [];
  if (type)   { conditions.push("f.type = ?");                                                   params.push(type); }
  if (search) { conditions.push("(f.categorie LIKE ? OR f.reference LIKE ?)");                   params.push(`%${search}%`, `%${search}%`); }
  const where = `WHERE ${conditions.join(" AND ")}`;
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT f.*, COALESCE(f.admin_nom, au.nom, u.nom) AS admin_nom
     FROM finance_entries f
     LEFT JOIN admin_users au ON au.id = f.admin_id
     LEFT JOIN utilisateurs u ON u.id = f.admin_id
     ${where} ORDER BY f.date_entree DESC, f.id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`, params
  );
  const [cnt] = await db.query<mysql.RowDataPacket[]>(
    `SELECT COUNT(*) AS cnt FROM finance_entries f ${where}`, params
  );
  const items = (rows as mysql.RowDataPacket[]).map(r => ({ ...r, montant: Number(r.montant) }));
  return { items: items as FinanceEntry[], total: Number(cnt[0]?.cnt ?? 0) };
}

// Cached column check for finance_entries
let _finCols: { mode_paiement: boolean; admin_id: boolean; compte_destination: boolean; admin_nom: boolean } | null = null;
export async function financeEntrieCols() {
  if (_finCols) return _finCols;
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'finance_entries'`
  );
  const names = new Set(rows.map(r => (r.COLUMN_NAME as string).toLowerCase()));
  // Auto-migrate optional columns
  if (!names.has("admin_id")) {
    try { await db.execute("ALTER TABLE finance_entries ADD COLUMN admin_id INT NULL"); } catch { /* already exists */ }
    names.add("admin_id");
  }
  if (!names.has("compte_destination")) {
    try { await db.execute("ALTER TABLE finance_entries ADD COLUMN compte_destination VARCHAR(30) NULL"); } catch { /* already exists */ }
    names.add("compte_destination");
  }
  if (!names.has("admin_nom")) {
    try { await db.execute("ALTER TABLE finance_entries ADD COLUMN admin_nom VARCHAR(150) NULL"); } catch { /* already exists */ }
    names.add("admin_nom");
  }
  // Ensure 'transfert' is in the type ENUM (older DBs may be missing it)
  try {
    await db.execute(
      `ALTER TABLE finance_entries MODIFY COLUMN type ENUM('caisse','depense','rentree','vente','transfert') NOT NULL`
    );
  } catch { /* already correct or DB doesn't support */ }
  // Ensure 'mix_by_yas' is in the mode_paiement ENUM
  if (names.has("mode_paiement")) {
    try {
      await db.execute(
        `ALTER TABLE finance_entries MODIFY COLUMN mode_paiement ENUM('especes','moov_money','tmoney','virement_bancaire','mix_by_yas') NULL`
      );
    } catch { /* already correct */ }
  }
  _finCols = {
    mode_paiement:      names.has("mode_paiement"),
    admin_id:           names.has("admin_id"),
    compte_destination: names.has("compte_destination"),
    admin_nom:          names.has("admin_nom"),
  };
  return _finCols;
}

export async function getFinanceStats(): Promise<FinanceStats> {
  const cols = await financeEntrieCols();

  const [netRows, transfersOut, transfersIn, summaryRow] = await Promise.all([
    // NET balance per account: ventes+rentrees+caisse as credits, depenses as debits
    cols.mode_paiement
      ? db.query<mysql.RowDataPacket[]>(
          `SELECT COALESCE(mode_paiement, 'especes') AS mode_paiement,
                  SUM(CASE
                    WHEN type IN ('caisse','rentree','vente') THEN montant
                    WHEN type = 'depense' THEN -montant
                    ELSE 0
                  END) AS net
           FROM finance_entries
           WHERE type != 'transfert'
           GROUP BY COALESCE(mode_paiement, 'especes')`
        ).then(([rows]) => rows as mysql.RowDataPacket[])
      : Promise.resolve([] as mysql.RowDataPacket[]),
    // Transfer outflows (debit from source account)
    cols.mode_paiement
      ? db.query<mysql.RowDataPacket[]>(
          `SELECT mode_paiement, SUM(montant) AS total
           FROM finance_entries WHERE type = 'transfert'
           GROUP BY mode_paiement`
        ).then(([rows]) => rows as mysql.RowDataPacket[])
      : Promise.resolve([] as mysql.RowDataPacket[]),
    // Transfer inflows (credit to destination account)
    cols.compte_destination
      ? db.query<mysql.RowDataPacket[]>(
          `SELECT compte_destination AS mode_paiement, SUM(montant) AS total
           FROM finance_entries WHERE type = 'transfert' AND compte_destination IS NOT NULL
           GROUP BY compte_destination`
        ).then(([rows]) => rows as mysql.RowDataPacket[])
      : Promise.resolve([] as mysql.RowDataPacket[]),
    // Summary totals (manual entries only, not ventes)
    db.query<mysql.RowDataPacket[]>(
      `SELECT
         SUM(CASE WHEN type IN ('caisse','rentree') THEN montant ELSE 0 END) AS recettes,
         SUM(CASE WHEN type = 'depense'             THEN montant ELSE 0 END) AS depenses
       FROM finance_entries`
    ).then(([[row]]) => row as mysql.RowDataPacket),
  ]);

  const modeMap: Record<string, number> = {};
  netRows.forEach(r => {
    if (r.mode_paiement) modeMap[r.mode_paiement as string] = Number(r.net ?? 0);
  });
  // Apply transfer debits
  transfersOut.forEach(r => {
    if (r.mode_paiement) modeMap[r.mode_paiement as string] = (modeMap[r.mode_paiement as string] ?? 0) - Number(r.total ?? 0);
  });
  // Apply transfer credits
  transfersIn.forEach(r => {
    if (r.mode_paiement) modeMap[r.mode_paiement as string] = (modeMap[r.mode_paiement as string] ?? 0) + Number(r.total ?? 0);
  });

  const especes           = modeMap["especes"]           ?? 0;
  const moov_money        = modeMap["moov_money"]        ?? 0;
  const virement_bancaire = modeMap["virement_bancaire"] ?? 0;
  const mix_by_yas        = (modeMap["mix_by_yas"] ?? 0) + (modeMap["tmoney"] ?? 0);

  return {
    total_recettes:    Number(summaryRow?.recettes ?? 0),
    total_depenses:    Number(summaryRow?.depenses ?? 0),
    solde_net:         especes + moov_money + virement_bancaire + mix_by_yas,
    especes,
    moov_money,
    virement_bancaire,
    mix_by_yas,
  };
}

let _lastFinanceRef = 0;
function genFinanceRef(type: string) {
  // References are unique in DB: two entries created in the same millisecond must differ
  _lastFinanceRef = Math.max(Date.now(), _lastFinanceRef + 1);
  const prefix = type === "depense" ? "DEP" : type === "caisse" ? "CAI" : type === "transfert" ? "TRF" : "ENT";
  return `${prefix}-${_lastFinanceRef}`;
}

export async function createFinanceEntry(data: {
  type:                FinanceEntry["type"];
  mode_paiement?:      string;
  compte_destination?: string;
  categorie?:          string;
  description?:        string;
  montant:             number;
  date_entree:         string;
  admin_id?:           number;
  admin_nom?:          string;
}, executor: Pick<mysql.Connection, "execute"> = db): Promise<number> {
  const cols      = await financeEntrieCols();
  const reference = genFinanceRef(data.type);

  const colNames: string[] = ["reference", "type", "categorie", "description", "montant", "date_entree"];
  const colVals:  (string | number | null)[] = [
    reference, data.type,
    data.categorie ?? null, data.description ?? null,
    data.montant, data.date_entree,
  ];
  if (cols.mode_paiement)      { colNames.push("mode_paiement");      colVals.push(data.mode_paiement ?? "especes"); }
  if (cols.compte_destination) { colNames.push("compte_destination"); colVals.push(data.compte_destination ?? null); }
  if (cols.admin_id)           { colNames.push("admin_id");           colVals.push(data.admin_id  ?? null); }
  if (cols.admin_nom)          { colNames.push("admin_nom");          colVals.push(data.admin_nom ?? null); }

  const [result] = await executor.execute<mysql.ResultSetHeader>(
    `INSERT INTO finance_entries (${colNames.join(", ")}) VALUES (${colNames.map(() => "?").join(", ")})`,
    colVals
  );
  return result.insertId;
}

export async function updateFinanceEntry(id: number, data: {
  mode_paiement?: string;
  categorie?:     string;
  description?:   string;
  montant?:       number;
  date_entree?:   string;
}) {
  const cols   = await financeEntrieCols();
  const fields: string[] = [];
  const params: (string | number | boolean | null | Buffer)[] = [];
  if (cols.mode_paiement && data.mode_paiement !== undefined) { fields.push("mode_paiement = ?"); params.push(data.mode_paiement); }
  if (data.categorie     !== undefined) { fields.push("categorie = ?");     params.push(data.categorie); }
  if (data.description   !== undefined) { fields.push("description = ?");   params.push(data.description); }
  if (data.montant       !== undefined) { fields.push("montant = ?");       params.push(data.montant); }
  if (data.date_entree   !== undefined) { fields.push("date_entree = ?");   params.push(data.date_entree); }
  if (!fields.length) return;
  params.push(id);
  await db.execute(`UPDATE finance_entries SET ${fields.join(", ")} WHERE id = ?`, params);
}

export async function deleteFinanceEntry(id: number) {
  await db.execute("DELETE FROM finance_entries WHERE id = ?", [id]);
}

// ── In-memory cache for getVentesStats — 60s TTL ─────────────────────────────
type VentesStatsResult = {
  factures: number; livraisons: number;
  ca_total: number; factures_payees: number;
  ventes_jour_montant: number; ventes_jour_count: number;
  commandes_livrees_jour: number; commandes_livrees_jour_count: number;
  depenses_jour: number; rentrees_jour: number; solde_jour: number;
};
let _ventesStatsCache: { data: VentesStatsResult; expiresAt: number } | null = null;
export function invalidateVentesStats() { _ventesStatsCache = null; }

export async function getVentesStats(): Promise<{
  factures: number; livraisons: number;
  ca_total: number; factures_payees: number;
  ventes_jour_montant: number; ventes_jour_count: number;
  commandes_livrees_jour: number; commandes_livrees_jour_count: number;
  depenses_jour: number;
  rentrees_jour: number;
  solde_jour: number;
}> {
  const now = Date.now();
  if (_ventesStatsCache && _ventesStatsCache.expiresAt > now) return _ventesStatsCache.data;

  // LEFT JOIN replaces the correlated EXISTS — one join scanned once instead of one subquery per row
  // Include confirmed/shipped/delivered site orders (not just delivered) so cash+MM confirmed orders show in ventes
  const SITE_JOIN = "LEFT JOIN orders _so ON _so.id = f.order_id AND _so.status IN ('confirmed','shipped','delivered')";
  const SITE_COND = "(f.source IS NULL OR f.source != 'site_order' OR _so.id IS NOT NULL)";
  const [[f], [l], [ca], [fp], [tj], [cj]] = await Promise.all([
    db.execute<mysql.RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM factures f ${SITE_JOIN} WHERE ${SITE_COND}`),
    db.execute<mysql.RowDataPacket[]>("SELECT COUNT(*) AS cnt FROM livraisons_ventes"),
    db.execute<mysql.RowDataPacket[]>(
      `SELECT COALESCE(SUM(
        CASE
          WHEN f.statut_paiement IN ('paye','paye_total') THEN CASE WHEN f.source = 'site_order' THEN f.sous_total ELSE f.total END
          WHEN f.statut_paiement = 'acompte'             THEN COALESCE(f.montant_acompte, 0)
          ELSE 0
        END
      ), 0) AS total FROM factures f ${SITE_JOIN} WHERE f.statut != 'annule' AND ${SITE_COND}`),
    db.execute<mysql.RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM factures f ${SITE_JOIN} WHERE f.statut = 'paye' AND ${SITE_COND}`),
    db.execute<mysql.RowDataPacket[]>(
      `SELECT COALESCE(SUM(montant), 0) AS montant, COUNT(*) AS cnt
       FROM finance_entries
       WHERE type = 'vente' AND DATE(date_entree) = CURDATE()`),
    db.execute<mysql.RowDataPacket[]>(
      `SELECT COALESCE(SUM(subtotal - COALESCE(coupon_remise, 0)), 0) AS montant, COUNT(*) AS cnt FROM orders WHERE status = 'delivered' AND DATE(delivered_at) = CURDATE()`
    ).catch(() => [[{ montant: 0, cnt: 0 }]] as [mysql.RowDataPacket[]]),
  ]);

  // Finance queries are optional — table may not exist yet on fresh DBs
  let depenses_jour = 0;
  let rentrees_jour = 0;
  let solde_jour    = 0;
  try {
    const [[sj]] = await db.execute<mysql.RowDataPacket[]>(
      `SELECT COALESCE(SUM(
         CASE WHEN type IN ('vente','rentree','caisse') THEN montant
              WHEN type = 'depense'                    THEN -montant
              ELSE 0 END
       ), 0) AS solde
       FROM finance_entries
       WHERE DATE(date_entree) = CURDATE() AND type != 'transfert'`
    );
    const [[dj]] = await db.execute<mysql.RowDataPacket[]>(
      `SELECT COALESCE(SUM(montant), 0) AS montant FROM finance_entries WHERE type = 'depense' AND DATE(date_entree) = CURDATE()`
    );
    const [[rj]] = await db.execute<mysql.RowDataPacket[]>(
      `SELECT COALESCE(SUM(montant), 0) AS montant FROM finance_entries WHERE type = 'rentree' AND DATE(date_entree) = CURDATE()`
    );
    solde_jour    = Number((sj as mysql.RowDataPacket)?.solde   ?? 0);
    depenses_jour = Number((dj as mysql.RowDataPacket)?.montant ?? 0);
    rentrees_jour = Number((rj as mysql.RowDataPacket)?.montant ?? 0);
  } catch { /* finance_entries table not yet created */ }

  const result: VentesStatsResult = {
    factures:               Number((f  as mysql.RowDataPacket[])[0]?.cnt     ?? 0),
    livraisons:             Number((l  as mysql.RowDataPacket[])[0]?.cnt     ?? 0),
    ca_total:               Number((ca as mysql.RowDataPacket[])[0]?.total   ?? 0),
    factures_payees:        Number((fp as mysql.RowDataPacket[])[0]?.cnt     ?? 0),
    ventes_jour_montant:    Number((tj as mysql.RowDataPacket[])[0]?.montant ?? 0),
    ventes_jour_count:      Number((tj as mysql.RowDataPacket[])[0]?.cnt     ?? 0),
    commandes_livrees_jour:       Number((cj as mysql.RowDataPacket[])[0]?.montant ?? 0),
    commandes_livrees_jour_count: Number((cj as mysql.RowDataPacket[])[0]?.cnt     ?? 0),
    depenses_jour,
    rentrees_jour,
    solde_jour,
  };
  _ventesStatsCache = { data: result, expiresAt: Date.now() + 60_000 };
  return result;
}

export async function getLivraisonsStats(): Promise<{
  total: number; en_attente: number; en_cours: number; livre: number;
}> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT
       COUNT(*) AS total,
       SUM(statut = 'en_attente') AS en_attente,
       SUM(statut IN ('acceptee','en_cours')) AS en_cours,
       SUM(statut = 'livre') AS livre
     FROM livraisons_ventes`
  );
  const r = (rows as mysql.RowDataPacket[])[0] ?? {};
  return {
    total:      Number(r.total      ?? 0),
    en_attente: Number(r.en_attente ?? 0),
    en_cours:   Number(r.en_cours   ?? 0),
    livre:      Number(r.livre      ?? 0),
  };
}

// ─── Fournisseurs ─────────────────────────────────────────────────────────────

export interface Fournisseur {
  id:         number;
  nom:        string;
  contact:    string | null;
  telephone:  string | null;
  email:      string | null;
  adresse:    string | null;
  note:       string | null;
  created_at: string;
}

export async function listFournisseurs(): Promise<Fournisseur[]> {
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    "SELECT id, nom, contact, telephone, email, adresse, note, created_at FROM fournisseurs ORDER BY nom LIMIT 500"
  );
  return rows as Fournisseur[];
}

export async function createFournisseur(data: Omit<Fournisseur, "id" | "created_at">): Promise<number> {
  const [result] = await db.execute<mysql.ResultSetHeader>(
    `INSERT INTO fournisseurs (nom, contact, telephone, email, adresse, note) VALUES (?,?,?,?,?,?)`,
    [data.nom, data.contact ?? null, data.telephone ?? null, data.email ?? null, data.adresse ?? null, data.note ?? null]
  );
  return result.insertId;
}

export async function updateFournisseur(id: number, data: Partial<Omit<Fournisseur, "id" | "created_at">>) {
  await db.execute(
    `UPDATE fournisseurs SET nom=?, contact=?, telephone=?, email=?, adresse=?, note=? WHERE id=?`,
    [data.nom ?? null, data.contact ?? null, data.telephone ?? null, data.email ?? null, data.adresse ?? null, data.note ?? null, id]
  );
}

export async function deleteFournisseur(id: number) {
  await db.execute("DELETE FROM fournisseurs WHERE id = ?", [id]);
}

// ─── Achats ───────────────────────────────────────────────────────────────────

export interface Achat {
  id:             number;
  fournisseur_id: number | null;
  fournisseur_nom?: string;
  nom_fournisseur?: string;
  reference:      string;
  date_achat:     string;
  statut:         "en_attente" | "recu";
  montant_total:  number;
  notes:          string | null;
  transport?:     "avion" | "bateau" | null;
}

export interface AchatItem {
  id:            number;
  achat_id:      number;
  produit_id:    number | null;
  produit_nom?:  string;
  designation:   string;
  quantite:      number;
  prix_unitaire: number;
}

export async function listAchats(limit = 50, offset = 0): Promise<Achat[]> {
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT a.*, f.nom AS fournisseur_nom
     FROM achats a
     LEFT JOIN fournisseurs f ON f.id = a.fournisseur_id
     ORDER BY a.date_achat DESC, a.id DESC
     LIMIT ${limit} OFFSET ${offset}`
  );
  return rows as Achat[];
}

export async function countAchats(): Promise<number> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>("SELECT COUNT(*) as cnt FROM achats");
  return Number(rows[0]?.cnt ?? 0);
}

export async function getAchatStats(): Promise<{ total: number; en_attente: number; recu: number; montant_total: number }> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT
       COUNT(*) AS total,
       SUM(statut = 'en_attente') AS en_attente,
       SUM(statut = 'recu') AS recu,
       COALESCE(SUM(montant_total), 0) AS montant_total
     FROM achats`
  );
  const r = rows[0] as mysql.RowDataPacket;
  return {
    total:        Number(r.total ?? 0),
    en_attente:   Number(r.en_attente ?? 0),
    recu:         Number(r.recu ?? 0),
    montant_total: Number(r.montant_total ?? 0),
  };
}

export async function getAchatById(id: number): Promise<{ achat: Achat; items: AchatItem[] } | null> {
  const [aRows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT a.*, f.nom AS fournisseur_nom FROM achats a LEFT JOIN fournisseurs f ON f.id = a.fournisseur_id WHERE a.id = ?`, [id]
  );
  if (!aRows[0]) return null;
  const [iRows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT ai.*, p.nom AS produit_nom FROM achat_items ai LEFT JOIN produits p ON p.id = ai.produit_id WHERE ai.achat_id = ?`, [id]
  );
  return { achat: aRows[0] as Achat, items: iRows as AchatItem[] };
}

export async function createAchat(data: {
  fournisseur_id: number | null;
  reference?:     string;
  date_achat:     string;
  statut:         string;
  note:           string | null;
  transport?:     string | null;
  items: Array<{ produit_id: number | null; designation: string; quantite: number; prix_unitaire: number }>;
}): Promise<number> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    // Auto-generate reference if not provided
    let reference = data.reference?.trim();
    if (!reference) {
      const year = new Date().getFullYear();
      const [cntRows] = await conn.execute<mysql.RowDataPacket[]>(
        `SELECT COUNT(*) AS cnt FROM achats WHERE YEAR(date_achat) = ?`, [year]
      );
      const num = (Number((cntRows[0] as mysql.RowDataPacket).cnt) + 1).toString().padStart(3, "0");
      reference = `ACH-${year}-${num}`;
    }
    const montant_total = data.items.reduce((s, i) => s + i.quantite * i.prix_unitaire, 0);
    // Ensure transport column exists (try/catch on ER_DUP_FIELDNAME like images_json)
    let hasTransport = false;
    try {
      await conn.execute(`ALTER TABLE achats ADD COLUMN transport VARCHAR(10) NULL`);
      hasTransport = true;
    } catch (e: unknown) {
      const err = e as { code?: string; message?: string };
      if (err?.code === "ER_DUP_FIELDNAME" || (err?.message ?? "").includes("Duplicate column")) {
        hasTransport = true;
      }
    }
    const achatCols  = ["fournisseur_id","reference","date_achat","statut","montant_total","notes"];
    const achatVals: (string | number | null)[] = [
      data.fournisseur_id ?? null, reference, data.date_achat, data.statut, montant_total, data.note ?? null,
    ];
    if (hasTransport) { achatCols.push("transport"); achatVals.push(data.transport ?? null); }
    const [res] = await conn.execute<mysql.ResultSetHeader>(
      `INSERT INTO achats (${achatCols.join(",")}) VALUES (${achatCols.map(() => "?").join(",")})`,
      achatVals
    );
    const achatId = res.insertId;
    if (data.items.length > 0) {
      const placeholders = data.items.map(() => "(?,?,?,?,?)").join(",");
      const values = data.items.flatMap(i => [achatId, i.produit_id ?? null, i.designation, i.quantite, i.prix_unitaire]);
      await conn.execute(
        `INSERT INTO achat_items (achat_id, produit_id, designation, quantite, prix_unitaire) VALUES ${placeholders}`,
        values
      );
    }
    await conn.commit();
    return achatId;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function updateAchatStatut(id: number, statut: string) {
  await db.execute("UPDATE achats SET statut = ? WHERE id = ?", [statut, id]);
}

export async function deleteAchat(id: number) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute("DELETE FROM achat_items WHERE achat_id = ?", [id]);
    await conn.execute("DELETE FROM achats WHERE id = ?", [id]);
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function updateAchat(id: number, data: {
  fournisseur_id?: number | null;
  date_achat?:     string;
  transport?:      string | null;
  note?:           string | null;
  items?: Array<{ produit_id: number | null; designation: string; quantite: number; prix_unitaire: number }>;
}) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const sets: string[] = [];
    const vals: (string | number | null)[] = [];
    if ("fournisseur_id" in data) { sets.push("fournisseur_id = ?"); vals.push(data.fournisseur_id ?? null); }
    if (data.date_achat)          { sets.push("date_achat = ?");     vals.push(data.date_achat); }
    if ("transport" in data)      { sets.push("transport = ?");      vals.push(data.transport ?? null); }
    if ("note" in data)           { sets.push("notes = ?");          vals.push(data.note ?? null); }
    if (data.items) {
      const montant_total = data.items.reduce((s, i) => s + i.quantite * i.prix_unitaire, 0);
      sets.push("montant_total = ?");
      vals.push(montant_total);
      await conn.execute("DELETE FROM achat_items WHERE achat_id = ?", [id]);
      if (data.items.length > 0) {
        const placeholders = data.items.map(() => "(?,?,?,?,?)").join(",");
        const values = data.items.flatMap(i => [id, i.produit_id ?? null, i.designation, i.quantite, i.prix_unitaire]);
        await conn.execute(
          `INSERT INTO achat_items (achat_id, produit_id, designation, quantite, prix_unitaire) VALUES ${placeholders}`,
          values
        );
      }
    }
    if (sets.length) {
      vals.push(id);
      await conn.execute(`UPDATE achats SET ${sets.join(", ")} WHERE id = ?`, vals);
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function recevoirAchat(id: number) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute<mysql.RowDataPacket[]>("SELECT statut FROM achats WHERE id = ?", [id]);
    if (!rows[0]) throw new Error("Achat introuvable.");
    if (rows[0].statut !== "en_attente") throw new Error("Cet achat n'est pas en attente.");
    await conn.execute("UPDATE achats SET statut = 'recu' WHERE id = ?", [id]);
    const [items] = await conn.execute<mysql.RowDataPacket[]>(
      "SELECT produit_id, quantite FROM achat_items WHERE achat_id = ? AND produit_id IS NOT NULL", [id]
    );
    if ((items as mysql.RowDataPacket[]).length > 0) {
      const cases = (items as mysql.RowDataPacket[]).map(() => "WHEN id = ? THEN COALESCE(stock_magasin, 0) + ?").join(" ");
      const ids   = (items as mysql.RowDataPacket[]).map(i => i.produit_id);
      const vals  = (items as mysql.RowDataPacket[]).flatMap(i => [i.produit_id, i.quantite]);
      await conn.execute(
        `UPDATE produits SET stock_magasin = CASE ${cases} END WHERE id IN (${ids.map(() => "?").join(",")})`,
        [...vals, ...ids]
      );
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// ─── Livreurs ──────────────────────────────────────────────────────────────────

export interface Livreur {
  id:             number;
  nom:            string;
  telephone:      string | null;
  numero_plaque:  string | null;
  code_acces:     string;
  statut:         "disponible" | "indisponible";
  created_at:     string;
}

async function ensureLivreurCols(): Promise<void> {
  return runOnce("livreur_cols", async () => {
    await db.execute(
      "ALTER TABLE livreurs ADD COLUMN numero_plaque VARCHAR(30) NULL AFTER telephone"
    ).catch(() => {});
  });
}

export async function listLivreurs(): Promise<Livreur[]> {
  await ensureLivreurCols();
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    "SELECT id, nom, telephone, numero_plaque, code_acces, statut, created_at FROM livreurs ORDER BY nom ASC LIMIT 200"
  );
  return rows as Livreur[];
}

export async function getLivreurByCode(code: string): Promise<Livreur | null> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT * FROM livreurs WHERE code_acces = ? LIMIT 1", [code]
  );
  return (rows[0] as Livreur) ?? null;
}

function generateCode(): string {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

export async function createLivreur(data: { nom: string; telephone?: string; numero_plaque?: string }): Promise<Livreur> {
  let code = generateCode();
  // Ensure uniqueness
  let [existing] = await db.execute<mysql.RowDataPacket[]>("SELECT id FROM livreurs WHERE code_acces = ?", [code]);
  while ((existing as mysql.RowDataPacket[]).length > 0) {
    code = generateCode();
    [existing] = await db.execute<mysql.RowDataPacket[]>("SELECT id FROM livreurs WHERE code_acces = ?", [code]);
  }
  const [result] = await db.execute<mysql.ResultSetHeader>(
    "INSERT INTO livreurs (nom, telephone, numero_plaque, code_acces) VALUES (?,?,?,?)",
    [data.nom, data.telephone ?? null, data.numero_plaque ?? null, code]
  );
  const [rows] = await db.execute<mysql.RowDataPacket[]>("SELECT * FROM livreurs WHERE id = ?", [result.insertId]);
  return rows[0] as Livreur;
}

export async function updateLivreur(id: number, data: { nom?: string; telephone?: string; numero_plaque?: string; statut?: Livreur["statut"] }) {
  const fields: string[] = [];
  const values: (string | number | boolean | null | Buffer)[] = [];
  if (data.nom           !== undefined) { fields.push("nom = ?");           values.push(data.nom); }
  if (data.telephone     !== undefined) { fields.push("telephone = ?");     values.push(data.telephone); }
  if (data.numero_plaque !== undefined) { fields.push("numero_plaque = ?"); values.push(data.numero_plaque); }
  if (data.statut        !== undefined) { fields.push("statut = ?");        values.push(data.statut); }
  if (fields.length === 0) return;
  values.push(id);
  await db.execute(`UPDATE livreurs SET ${fields.join(", ")} WHERE id = ?`, values);
}

export async function deleteLivreur(id: number) {
  await db.execute("DELETE FROM livreurs WHERE id = ?", [id]);
}

// ─── Livreur Inscriptions ──────────────────────────────────────────────────────

export interface LivreurInscription {
  id:                 number;
  nom:                string;
  telephone:          string;
  numero_plaque:      string | null;
  carte_identite_url: string | null;
  password_hash:      string;
  statut:             "en_attente" | "approuve" | "rejete";
  note_admin:         string | null;
  created_at:         string;
}

export async function ensureLivreurInscriptionsTable(): Promise<void> {
  return runOnce("livreur_inscriptions", async () => {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS livreur_inscriptions (
        id                 INT AUTO_INCREMENT PRIMARY KEY,
        nom                VARCHAR(100) NOT NULL,
        telephone          VARCHAR(30)  NOT NULL,
        numero_plaque      VARCHAR(30)  NULL,
        carte_identite_url TEXT         NULL,
        password_hash      VARCHAR(255) NOT NULL,
        statut             ENUM('en_attente','approuve','rejete') NOT NULL DEFAULT 'en_attente',
        note_admin         TEXT         NULL,
        created_at         TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    // Plain ALTER TABLE (no IF NOT EXISTS — MySQL-compatible, error = column exists = OK)
    await db.execute("ALTER TABLE livreur_inscriptions ADD COLUMN carte_identite_url TEXT NULL AFTER numero_plaque").catch(() => {});
  });
}

export async function createLivreurInscription(data: {
  nom: string; telephone: string; numero_plaque?: string;
  carte_identite_url?: string; password_hash: string;
}): Promise<number> {
  await ensureLivreurInscriptionsTable();
  const [res] = await db.execute<mysql.ResultSetHeader>(
    "INSERT INTO livreur_inscriptions (nom, telephone, numero_plaque, carte_identite_url, password_hash) VALUES (?,?,?,?,?)",
    [data.nom, data.telephone, data.numero_plaque ?? null, data.carte_identite_url ?? null, data.password_hash]
  );
  return res.insertId;
}

export async function listLivreurInscriptions(statut?: string): Promise<LivreurInscription[]> {
  await ensureLivreurInscriptionsTable();
  const where = statut ? "WHERE statut = ?" : "";
  const params = statut ? [statut] : [];
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT id, nom, telephone, numero_plaque, carte_identite_url, statut, note_admin, created_at FROM livreur_inscriptions ${where} ORDER BY created_at DESC LIMIT 200`,
    params
  );
  return rows as LivreurInscription[];
}

export async function getLivreurInscriptionById(id: number): Promise<LivreurInscription | null> {
  await ensureLivreurInscriptionsTable();
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT * FROM livreur_inscriptions WHERE id = ? LIMIT 1", [id]
  );
  return (rows[0] as LivreurInscription) ?? null;
}

export async function updateLivreurInscriptionStatut(id: number, statut: "approuve" | "rejete", note?: string): Promise<void> {
  await db.execute(
    "UPDATE livreur_inscriptions SET statut = ?, note_admin = ? WHERE id = ?",
    [statut, note ?? null, id]
  );
}

// ─── Livraisons (enrichi) ──────────────────────────────────────────────────────

export interface LivraisonAdmin {
  id:                number;
  reference:         string;
  facture_id:        number | null;
  client_nom:        string;
  client_tel:        string | null;
  adresse:           string | null;
  contact_livraison: string | null;
  lien_localisation: string | null;
  livreur_id:        number | null;
  livreur:           string | null;
  montant_livraison: number | null;
  statut:            "en_attente" | "acceptee" | "en_cours" | "livre" | "echoue";
  note:              string | null;
  livree_le:         string | null;
  created_at:        string;
}

export async function ensureLivraisonCols(): Promise<void> {
  return runOnce("livraison_cols", async () => {
    const alters: string[] = [
      "ALTER TABLE livraisons_ventes ADD COLUMN montant_livraison DECIMAL(10,2) NULL",
      "ALTER TABLE livraisons_ventes ADD COLUMN livree_le DATETIME NULL",
      "ALTER TABLE livraisons_ventes ADD COLUMN note TEXT NULL",
      "ALTER TABLE livraisons_ventes ADD COLUMN livreur VARCHAR(255) NULL",
      "ALTER TABLE livraisons_ventes ADD COLUMN order_id INT NULL",
      "ALTER TABLE livraisons_ventes ADD UNIQUE KEY uk_order_id (order_id)",
      "ALTER TABLE livraisons_ventes MODIFY COLUMN statut ENUM('en_attente','acceptee','en_cours','livre','echoue') NOT NULL DEFAULT 'en_attente'",
      "ALTER TABLE livraisons_ventes DROP FOREIGN KEY livraisons_ventes_ibfk_2",
    ];
    for (const sql of alters) {
      await db.execute(sql).catch(() => {});
    }
  });
}

export async function listLivraisonsAdmin(opts: {
  limit?: number; offset?: number; search?: string; statut?: string;
} = {}): Promise<{ items: LivraisonAdmin[]; total: number }> {
  await ensureLivraisonCols();
  const { limit = 50, offset = 0, search, statut } = opts;
  const conditions: string[] = [];
  const params: (string | number | boolean | null | Buffer)[] = [];
  if (search) { conditions.push("(lv.client_nom LIKE ? OR lv.reference LIKE ?)"); params.push(`%${search}%`, `%${search}%`); }
  if (statut) { conditions.push("lv.statut = ?"); params.push(statut); }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const [[rows], [cnt]] = await Promise.all([
    db.query<mysql.RowDataPacket[]>(
      `SELECT lv.*, li.nom AS livreur_nom
       FROM livraisons_ventes lv
       LEFT JOIN utilisateurs li ON li.id = lv.livreur_id
       ${where}
       ORDER BY lv.created_at DESC
       LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
      params
    ),
    db.query<mysql.RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM livraisons_ventes lv ${where}`, params
    ),
  ]);
  return {
    items: (rows as mysql.RowDataPacket[]).map(r => ({ ...r, livreur: r.livreur_nom ?? r.livreur })) as LivraisonAdmin[],
    total: Number((cnt as mysql.RowDataPacket[])[0]?.cnt ?? 0),
  };
}

export async function updateLivraisonAdmin(id: number, data: {
  statut?: LivraisonAdmin["statut"];
  livreur_id?: number | null;
  note?: string;
}) {
  const fields: string[] = [];
  const values: (string | number | boolean | null | Buffer)[] = [];
  if (data.statut     !== undefined) { fields.push("statut = ?");     values.push(data.statut); }
  if (data.livreur_id !== undefined) { fields.push("livreur_id = ?"); values.push(data.livreur_id); }
  if (data.note       !== undefined) { fields.push("note = ?");       values.push(data.note); }
  if (data.statut === "livre") { fields.push("livree_le = NOW()"); }
  if (fields.length === 0) return;
  values.push(id);
  await db.execute(`UPDATE livraisons_ventes SET ${fields.join(", ")} WHERE id = ?`, values);

  // When delivery is confirmed, create the finance entry for the linked facture
  if (data.statut === "livre") {
    const [[liv]] = await db.execute<mysql.RowDataPacket[]>(
      `SELECT lv.facture_id, lv.order_id, f.reference, f.client_nom, f.total, f.sous_total,
              f.statut_paiement, f.montant_acompte, f.mode_paiement, f.source
       FROM livraisons_ventes lv
       LEFT JOIN factures f ON f.id = lv.facture_id
       WHERE lv.id = ? LIMIT 1`, [id]
    );
    const f = liv as mysql.RowDataPacket | undefined;
    // Site order livraisons (order_id set): finance entry handled by ensureOrderVente on delivery
    if (!f?.order_id && f?.reference && f.statut_paiement && f.statut_paiement !== "non_paye") {
      const montant = f.statut_paiement === "acompte"
        ? Number(f.montant_acompte ?? 0)
        : Number(f.source === "site_order" ? f.sous_total : f.total);
      if (montant > 0) {
        await createFinanceEntry({
          type:          "vente",
          mode_paiement: f.mode_paiement ?? "especes",
          categorie:     "Vente boutique",
          description:   `Vente ${f.reference} – ${f.client_nom}`,
          montant,
          date_entree:   new Date().toISOString().slice(0, 10),
        }).catch(() => {});
      }
    }
    invalidateVentesStats();
  }
}

// Called by driver: accept a delivery (atomic — only if still en_attente)
export async function accepterLivraison(livraisonId: number, livreurId: number, montantLivraison?: number): Promise<boolean> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute<mysql.RowDataPacket[]>(
      "SELECT id, statut FROM livraisons_ventes WHERE id = ? FOR UPDATE", [livraisonId]
    );
    const liv = rows[0] as mysql.RowDataPacket | undefined;
    if (!liv || liv.statut !== "en_attente") {
      await conn.rollback();
      return false;
    }
    const [livreurRow] = await conn.execute<mysql.RowDataPacket[]>(
      "SELECT nom FROM utilisateurs WHERE id = ?", [livreurId]
    );
    const nomLivreur = (livreurRow[0] as mysql.RowDataPacket)?.nom ?? null;
    await conn.execute(
      "UPDATE livraisons_ventes SET statut = 'acceptee', livreur_id = ?, livreur = ?, montant_livraison = ? WHERE id = ?",
      [livreurId, nomLivreur, montantLivraison ?? null, livraisonId]
    );
    await conn.commit();
    return true;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function createManualLivraison(data: {
  client_nom:         string;
  client_tel?:        string;
  adresse?:           string;
  contact_livraison?: string;
  lien_localisation?: string;
  note?:              string;
}): Promise<number> {
  const reference = generateVenteRef("LV");
  const [result] = await db.execute<mysql.ResultSetHeader>(
    `INSERT INTO livraisons_ventes
       (reference, facture_id, client_nom, client_tel, adresse, contact_livraison, lien_localisation, statut, note)
     VALUES (?, NULL, ?, ?, ?, ?, ?, 'en_attente', ?)`,
    [
      reference,
      data.client_nom,
      data.client_tel   ?? null,
      data.adresse      ?? null,
      data.contact_livraison ?? null,
      data.lien_localisation ?? null,
      data.note         ?? null,
    ]
  );
  return result.insertId;
}

// For driver page: get deliveries available (en_attente) + their own accepted ones
export async function getLivraisonsForLivreur(livreurId: number): Promise<LivraisonAdmin[]> {
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT lv.*, li.nom AS livreur_nom
     FROM livraisons_ventes lv
     LEFT JOIN utilisateurs li ON li.id = lv.livreur_id
     WHERE lv.statut = 'en_attente'
        OR (lv.livreur_id = ? AND lv.statut NOT IN ('livre','echoue'))
     ORDER BY lv.created_at DESC`,
    [livreurId]
  );
  return (rows as mysql.RowDataPacket[]).map(r => ({ ...r, livreur: r.livreur_nom ?? r.livreur })) as LivraisonAdmin[];
}

// ─── Boutique Clients ─────────────────────────────────────────────────────────

export interface BoutiqueClient {
  id:           number;
  nom:          string;
  telephone:    string | null;
  email:        string | null;
  localisation: string | null;
  type_client:  "particulier" | "professionnel";
  solde:        number;  // effective balance: solde_manuel - unpaid invoices
  solde_manuel: number;  // manually entered advance (+) / debt (-)
  notes:        string | null;
  created_at:   string;
  updated_at:   string;
}

// Last 8 digits of a phone number, so "+228 90 22 64 91", "22890226491" and "90226491" match.
const BC_PHONE_SQL = "RIGHT(REGEXP_REPLACE(COALESCE(bc.telephone, ''), '[^0-9]', ''), 8)";
const F_PHONE_SQL  = "RIGHT(REGEXP_REPLACE(COALESCE(f.client_tel, ''), '[^0-9]', ''), 8)";

// JS counterpart of BC_PHONE_SQL / F_PHONE_SQL.
export function phoneKey(telephone: string | null | undefined): string {
  return (telephone ?? "").replace(/[^0-9]/g, "").slice(-8);
}

// Id of a client already using this phone number, whatever its formatting.
export async function findBoutiqueClientIdByPhone(telephone: string): Promise<number | null> {
  const key = phoneKey(telephone);
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    key
      ? `SELECT bc.id FROM boutique_clients bc WHERE ${BC_PHONE_SQL} = ? ORDER BY bc.id LIMIT 1`
      : "SELECT bc.id FROM boutique_clients bc WHERE bc.telephone = ? ORDER BY bc.id LIMIT 1",
    [key || telephone.trim()]
  );
  return rows[0] ? Number(rows[0].id) : null;
}

export function isSamePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  return phoneKey(a) === phoneKey(b) && (phoneKey(a) !== "" || (a ?? "").trim() === (b ?? "").trim());
}

// Adds the buyer to boutique_clients unless a client already uses this phone number.
async function syncBoutiqueClient(nom: string, telephone: string, email?: string | null): Promise<void> {
  if (await findBoutiqueClientIdByPhone(telephone)) return;
  await db.execute(
    "INSERT INTO boutique_clients (nom, telephone, email, type_client) VALUES (?, ?, ?, 'particulier')",
    [nom.trim(), telephone.trim(), email ?? null]
  );
}

// Per boutique client: total purchases and amount still due on non-cancelled invoices.
// Each invoice is attributed to exactly one client so duplicates never double-count:
// phone match first (lowest id when several cards share the number), otherwise a name
// match only when that name is unique. Ambiguous invoices are left unattributed.
// Lookups are pre-aggregated once and hash-joined instead of being re-run per invoice.
const FACTURE_CLIENT_JOINS_SQL = `
    LEFT JOIN (
      SELECT ${BC_PHONE_SQL} AS tel8, MIN(bc.id) AS id
      FROM boutique_clients bc GROUP BY tel8 HAVING LENGTH(tel8) = 8
    ) by_phone ON by_phone.tel8 = ${F_PHONE_SQL}
    LEFT JOIN (
      SELECT UPPER(TRIM(bc.nom)) AS nom_key, MIN(bc.id) AS id
      FROM boutique_clients bc GROUP BY nom_key HAVING COUNT(*) = 1
    ) by_name ON by_name.nom_key = UPPER(TRIM(f.client_nom))`;
const FACTURE_CLIENT_ID_SQL = "COALESCE(by_phone.id, by_name.id)";

const CLIENT_FACTURES_SQL = `
  SELECT a.client_id, SUM(a.total) AS total_achats, SUM(a.reste) AS reste_du
  FROM (
    SELECT f.total,
      GREATEST(0, f.total - CASE
        WHEN f.statut_paiement IN ('paye_total', 'paye') OR f.statut = 'paye' THEN f.total
        ELSE COALESCE(
          NULLIF(fp.paye, 0),
          CASE WHEN f.statut_paiement = 'acompte' THEN COALESCE(f.montant_acompte, 0) ELSE 0 END
        )
      END) AS reste,
      ${FACTURE_CLIENT_ID_SQL} AS client_id
    FROM factures f
    LEFT JOIN (
      SELECT facture_id, SUM(montant) AS paye FROM facture_paiements GROUP BY facture_id
    ) fp ON fp.facture_id = f.id
    ${FACTURE_CLIENT_JOINS_SQL}
    WHERE f.statut <> 'annule'
  ) a
  WHERE a.client_id IS NOT NULL
  GROUP BY a.client_id`;

const CLIENT_SOLDE_SQL = "(bc.solde - COALESCE(cf.reste_du, 0))";

const CLIENTS_WITH_SOLDE_FROM = `
  FROM boutique_clients bc
  LEFT JOIN (${CLIENT_FACTURES_SQL}) cf ON cf.client_id = bc.id`;

const CLIENT_COLUMNS_SQL = `bc.id, bc.nom, bc.telephone, bc.email, bc.localisation, bc.type_client,
  bc.notes, bc.created_at, bc.updated_at,
  bc.solde AS solde_manuel, ROUND(${CLIENT_SOLDE_SQL}, 2) AS solde`;

function toBoutiqueClient(row: mysql.RowDataPacket): BoutiqueClient {
  return {
    ...(row as BoutiqueClient),
    solde:        Number(row.solde ?? 0),
    solde_manuel: Number(row.solde_manuel ?? 0),
  };
}

function boutiqueClientConditions(search: string, filtre: "tous" | "debiteurs" | "dettes") {
  const conditions: string[] = [];
  const params: string[] = [];
  if (search) {
    conditions.push("(bc.nom LIKE ? OR bc.telephone LIKE ?)");
    params.push(`%${search}%`, `%${search}%`);
  }
  if (filtre === "debiteurs") conditions.push(`${CLIENT_SOLDE_SQL} < 0`);
  else if (filtre === "dettes") conditions.push(`${CLIENT_SOLDE_SQL} > 0`);
  return { where: conditions.length ? `WHERE ${conditions.join(" AND ")}` : "", params };
}

export interface BoutiqueClientStats {
  total:          number;
  en_avance:      number;   // solde > 0
  debiteurs:      number;   // solde < 0
  total_avance:   number;   // sum of positive balances
  total_du:       number;   // sum owed by debtors (positive amount)
  solde_moyen:    number;
  segments:       { type_client: string; count: number }[];
  acquisitions:   { mois: string; count: number }[];  // last 6 months
  top_debiteurs:  BoutiqueClient[];
  top_depensiers: { id: number; nom: string; telephone: string | null; type_client: string; total_achats: number }[];
  derniers:       BoutiqueClient[];
}

async function ensureBoutiqueClientsTable(): Promise<void> {
  return runOnce("boutique_clients", async () => {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS boutique_clients (
        id           INT AUTO_INCREMENT PRIMARY KEY,
        nom          VARCHAR(255) NOT NULL,
        telephone    VARCHAR(20),
        email        VARCHAR(150),
        localisation VARCHAR(255),
        type_client  ENUM('particulier','professionnel') NOT NULL DEFAULT 'particulier',
        solde        DECIMAL(15,2) NOT NULL DEFAULT 0,
        notes        TEXT,
        created_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_nom       (nom),
        INDEX idx_telephone (telephone)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    const [[cnt]] = await db.execute<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS n FROM boutique_clients"
    );
    if (Number((cnt as mysql.RowDataPacket).n ?? 0) === 0) {
      await db.execute(`
        INSERT INTO boutique_clients (nom, telephone, email, type_client)
        SELECT nom, telephone, email, 'particulier'
        FROM clients
        WHERE telephone IS NOT NULL AND telephone != ''
      `).catch(() => {});
    }
  });
}

export async function listBoutiqueClients(
  limit: number,
  offset: number,
  search: string,
  filtre: "tous" | "debiteurs" | "dettes"
): Promise<BoutiqueClient[]> {
  await ensureBoutiqueClientsTable();
  await ensureFacturePaiementsTable();
  const { where, params } = boutiqueClientConditions(search, filtre);
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT ${CLIENT_COLUMNS_SQL} ${CLIENTS_WITH_SOLDE_FROM} ${where}
     ORDER BY bc.nom ASC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  return rows.map(toBoutiqueClient);
}

export async function countBoutiqueClients(
  search: string,
  filtre: "tous" | "debiteurs" | "dettes"
): Promise<number> {
  await ensureFacturePaiementsTable();
  const { where, params } = boutiqueClientConditions(search, filtre);
  // The invoice join is only needed when filtering on the computed balance.
  const from = filtre === "tous" ? "FROM boutique_clients bc" : CLIENTS_WITH_SOLDE_FROM;
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT COUNT(*) AS cnt ${from} ${where}`,
    params
  );
  return Number((rows[0] as mysql.RowDataPacket).cnt ?? 0);
}

export async function getBoutiqueClientById(id: number): Promise<BoutiqueClient | null> {
  await ensureFacturePaiementsTable();
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT ${CLIENT_COLUMNS_SQL} ${CLIENTS_WITH_SOLDE_FROM} WHERE bc.id = ?`, [id]
  );
  return rows[0] ? toBoutiqueClient(rows[0]) : null;
}

export async function createBoutiqueClient(data: Partial<BoutiqueClient>): Promise<number> {
  const [result] = await db.execute<mysql.ResultSetHeader>(
    `INSERT INTO boutique_clients (nom, telephone, email, localisation, type_client, solde, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      data.nom ?? "",
      data.telephone ?? null,
      data.email ?? null,
      data.localisation ?? null,
      data.type_client ?? "particulier",
      data.solde ?? 0,
      data.notes ?? null,
    ]
  );
  return result.insertId;
}

export async function updateBoutiqueClient(id: number, data: Partial<BoutiqueClient>): Promise<void> {
  const fields: string[] = [];
  const values: (string | number | boolean | null | Buffer)[] = [];

  if (data.nom          !== undefined) { fields.push("nom = ?");          values.push(data.nom); }
  if (data.telephone    !== undefined) { fields.push("telephone = ?");    values.push(data.telephone); }
  if (data.email        !== undefined) { fields.push("email = ?");        values.push(data.email); }
  if (data.localisation !== undefined) { fields.push("localisation = ?"); values.push(data.localisation); }
  if (data.type_client  !== undefined) { fields.push("type_client = ?");  values.push(data.type_client); }
  if (data.solde        !== undefined) { fields.push("solde = ?");        values.push(data.solde); }
  if (data.notes        !== undefined) { fields.push("notes = ?");        values.push(data.notes); }

  if (fields.length === 0) return;
  values.push(id);
  await db.execute(`UPDATE boutique_clients SET ${fields.join(", ")} WHERE id = ?`, values);
}

export async function deleteBoutiqueClient(id: number): Promise<void> {
  await db.execute("DELETE FROM boutique_clients WHERE id = ?", [id]);
}

export async function getBoutiqueClientsStats(): Promise<BoutiqueClientStats> {
  await ensureBoutiqueClientsTable();
  await ensureFacturePaiementsTable();

  const [[kpis], [segments], [acquisitions], [topDebiteurs], [topDepensiers], [derniers]] =
    await Promise.all([
      db.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS total,
        SUM(${CLIENT_SOLDE_SQL} > 0) AS en_avance, SUM(${CLIENT_SOLDE_SQL} < 0) AS debiteurs,
        ROUND(SUM(GREATEST(${CLIENT_SOLDE_SQL}, 0)), 2) AS total_avance,
        ROUND(SUM(GREATEST(-${CLIENT_SOLDE_SQL}, 0)), 2) AS total_du,
        ROUND(AVG(${CLIENT_SOLDE_SQL}), 2) AS solde_moyen ${CLIENTS_WITH_SOLDE_FROM}`),
      db.query<mysql.RowDataPacket[]>(`SELECT type_client, COUNT(*) AS count
        FROM boutique_clients GROUP BY type_client`),
      db.query<mysql.RowDataPacket[]>(`SELECT DATE_FORMAT(created_at, '%b') AS mois,
        COUNT(*) AS count FROM boutique_clients
        WHERE created_at >= DATE_SUB(NOW(), INTERVAL 6 MONTH)
        GROUP BY YEAR(created_at), MONTH(created_at), mois
        ORDER BY YEAR(created_at), MONTH(created_at)`),
      db.query<mysql.RowDataPacket[]>(`SELECT ${CLIENT_COLUMNS_SQL} ${CLIENTS_WITH_SOLDE_FROM}
        WHERE ${CLIENT_SOLDE_SQL} < 0
        ORDER BY ${CLIENT_SOLDE_SQL} ASC LIMIT 5`),
      db.query<mysql.RowDataPacket[]>(`SELECT bc.id, bc.nom, bc.telephone, bc.type_client,
          ROUND(cf.total_achats, 2) AS total_achats
        FROM boutique_clients bc
        JOIN (${CLIENT_FACTURES_SQL}) cf ON cf.client_id = bc.id
        WHERE cf.total_achats > 0
        ORDER BY cf.total_achats DESC LIMIT 5`),
      db.query<mysql.RowDataPacket[]>(`SELECT ${CLIENT_COLUMNS_SQL} ${CLIENTS_WITH_SOLDE_FROM}
        ORDER BY bc.created_at DESC LIMIT 8`),
    ]);

  const kpi = kpis[0] as mysql.RowDataPacket;
  return {
    total: Number(kpi?.total ?? 0),
    en_avance: Number(kpi?.en_avance ?? 0),
    debiteurs: Number(kpi?.debiteurs ?? 0),
    total_avance: Number(kpi?.total_avance ?? 0),
    total_du: Number(kpi?.total_du ?? 0),
    solde_moyen: Number(kpi?.solde_moyen ?? 0),
    segments: segments as { type_client: string; count: number }[],
    acquisitions: acquisitions as { mois: string; count: number }[],
    top_debiteurs: topDebiteurs.map(toBoutiqueClient),
    top_depensiers: topDepensiers.map(r => ({
      id: r.id as number, nom: r.nom as string, telephone: r.telephone as string | null,
      type_client: r.type_client as string, total_achats: Number(r.total_achats ?? 0),
    })),
    derniers: derniers.map(toBoutiqueClient),
  };
}

// ─── VITRINE — Fidélité, Parrainage, Newsletter, Comptes clients ──────────────

export async function listLoyaltyClients() {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(`
    SELECT
      lp.telephone,
      MAX(c.nom) AS nom,
      SUM(lp.points) AS total_points,
      MAX(lp.created_at) AS last_date,
      COUNT(*) AS nb_transactions
    FROM loyalty_points lp
    LEFT JOIN clients c
      ON RIGHT(REGEXP_REPLACE(c.telephone, '[^0-9]', ''), 8)
       = RIGHT(REGEXP_REPLACE(lp.telephone, '[^0-9]', ''), 8)
    GROUP BY lp.telephone
    ORDER BY total_points DESC
  `);
  return rows as {
    telephone: string; nom: string | null;
    total_points: number; last_date: string; nb_transactions: number;
  }[];
}

export async function getLoyaltyHistory(telephone: string) {
  const digits = telephone.replace(/\D/g, "").slice(-8);
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT * FROM loyalty_points
     WHERE RIGHT(REGEXP_REPLACE(telephone, '[^0-9]', ''), 8) = ?
     ORDER BY created_at DESC LIMIT 50`,
    [digits]
  );
  return rows as { id: number; telephone: string; points: number; reason: string; created_at: string }[];
}

export async function addLoyaltyPointsManual(telephone: string, points: number, reason: string) {
  await db.execute(
    `INSERT INTO loyalty_points (telephone, points, reason, created_at) VALUES (?, ?, ?, NOW())`,
    [telephone, points, reason]
  );
}

export async function addFidelitePoints(telephone: string, points: number, reason: string) {
  return addLoyaltyPointsManual(telephone, points, reason);
}

export async function listReferrals() {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT * FROM referrals ORDER BY uses_count DESC, created_at DESC`
  );
  return rows as {
    id: number; nom: string; telephone: string; code: string;
    uses_count: number; gains_total: number; created_at: string;
  }[];
}

export async function listNewsletterSubscribers() {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT * FROM newsletter_subscribers ORDER BY subscribed_at DESC`
  );
  return rows as { id: number; email: string; subscribed_at: string }[];
}

export async function subscribeNewsletter(email: string) {
  await db.execute(
    `INSERT IGNORE INTO newsletter_subscribers (email, subscribed_at) VALUES (?, NOW())`,
    [email]
  );
}

export async function deleteNewsletterSubscriber(id: number) {
  await db.execute(`DELETE FROM newsletter_subscribers WHERE id = ?`, [id]);
}

export async function listSiteClients() {
  try {
    const [rows] = await db.execute<mysql.RowDataPacket[]>(`
      SELECT id, nom, email, telephone,
             google_id IS NOT NULL AS via_google,
             password IS NOT NULL  AS via_password,
             statut, created_at
      FROM clients
      WHERE password IS NOT NULL OR google_id IS NOT NULL
      ORDER BY created_at DESC
    `);
    return rows as {
      id: number; nom: string; email: string | null; telephone: string | null;
      via_google: number; via_password: number; statut: string; created_at: string;
    }[];
  } catch {
    return [];
  }
}

export async function getLoyaltyStats() {
  try {
    const [[r]] = await db.execute<mysql.RowDataPacket[]>(`
      SELECT
        COUNT(DISTINCT telephone) AS nb_clients,
        SUM(CASE WHEN points > 0 THEN points ELSE 0 END) AS total_distribues,
        ABS(SUM(CASE WHEN points < 0 THEN points ELSE 0 END)) AS total_echanges
      FROM loyalty_points
    `);
    return {
      nb_clients:       Number(r?.nb_clients ?? 0),
      total_distribues: Number(r?.total_distribues ?? 0),
      total_echanges:   Number(r?.total_echanges ?? 0),
    };
  } catch { return { nb_clients: 0, total_distribues: 0, total_echanges: 0 }; }
}

// ─── Marques ─────────────────────────────────────────────────────────────────

export interface AdminMarque {
  id:          number;
  nom:         string;
  description: string;
  nb_produits: number;
}

async function ensureMarquesTable() {
  return runOnce("marques", async () => {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS marques (
        id          INT AUTO_INCREMENT PRIMARY KEY,
        nom         VARCHAR(255) NOT NULL,
        description TEXT,
        created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    const [cols] = await db.execute<mysql.RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME   = 'produits'
         AND COLUMN_NAME  = 'marque_id'`
    );
    if (Number((cols as mysql.RowDataPacket[])[0]?.cnt ?? 0) === 0) {
      await db.execute(`ALTER TABLE produits ADD COLUMN marque_id INT NULL`).catch(() => {});
    }
  });
}

export async function listAdminMarques(): Promise<AdminMarque[]> {
  await ensureMarquesTable();
  const [rows] = await db.execute<mysql.RowDataPacket[]>(`
    SELECT m.id, m.nom, COALESCE(m.description, '') AS description,
           COUNT(p.id) AS nb_produits
    FROM marques m
    LEFT JOIN produits p ON p.marque_id = m.id
    GROUP BY m.id
    ORDER BY m.nom
  `);
  return (rows as mysql.RowDataPacket[]).map(r => ({
    id:          Number(r.id),
    nom:         String(r.nom),
    description: String(r.description ?? ""),
    nb_produits: Number(r.nb_produits ?? 0),
  }));
}

export async function createMarque(data: { nom: string; description: string }) {
  await ensureMarquesTable();
  const [res] = await db.execute<mysql.ResultSetHeader>(
    `INSERT INTO marques (nom, description) VALUES (?, ?)`,
    [data.nom, data.description || null]
  );
  return res.insertId;
}

export async function updateMarque(id: number, data: { nom: string; description: string }) {
  await db.execute(
    `UPDATE marques SET nom = ?, description = ? WHERE id = ?`,
    [data.nom, data.description || null, id]
  );
}

export async function deleteMarque(id: number) {
  await db.execute(`DELETE FROM marques WHERE id = ?`, [id]);
}

/* ─── Token version — JWT revocation ─── */
export async function ensureTokenVersionCols() {
  const alters = [
    "ALTER TABLE admin_users ADD COLUMN token_version INT NOT NULL DEFAULT 0",
    "ALTER TABLE utilisateurs ADD COLUMN token_version INT NOT NULL DEFAULT 0",
  ];
  for (const sql of alters) {
    try { await db.execute(sql); } catch { /* column already exists */ }
  }
}

export async function getTokenVersion(table: "admin_users" | "utilisateurs", id: number): Promise<number> {
  const col = table === "admin_users" ? "id" : "id";
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT token_version FROM ${table} WHERE ${col} = ? LIMIT 1`, [id]
  );
  return Number((rows as mysql.RowDataPacket[])[0]?.token_version ?? 0);
}

export async function incrementTokenVersion(table: "admin_users" | "utilisateurs", id: number): Promise<void> {
  await db.execute(
    `UPDATE ${table} SET token_version = token_version + 1 WHERE id = ?`, [id]
  );
}

// ─── Performance indexes — idempotent, run at startup ────────────────────────
export async function ensureIndexes(): Promise<void> {
  const indexes: [string, string][] = [
    // factures — filtres fréquents sur statut, date, order_id et statut_paiement
    ["CREATE INDEX idx_fac_statut     ON factures (statut)",          "factures.statut"],
    ["CREATE INDEX idx_fac_created    ON factures (created_at)",       "factures.created_at"],
    ["CREATE INDEX idx_fac_order_id   ON factures (order_id)",         "factures.order_id"],
    ["CREATE INDEX idx_fac_statut_pmt ON factures (statut_paiement)",  "factures.statut_paiement"],
    ["CREATE INDEX idx_fac_source     ON factures (source(20))",       "factures.source"],
    // orders — LEFT JOIN + filtre status/updated_at
    ["CREATE INDEX idx_ord_status     ON orders (status)",             "orders.status"],
    ["CREATE INDEX idx_ord_status_upd ON orders (status, updated_at)", "orders.status+updated_at"],
    // finance_entries — GROUP BY type + filtre date + ORDER BY date_entree
    ["CREATE INDEX idx_fe_type_date   ON finance_entries (type, date_entree)", "finance_entries.type+date_entree"],
    ["CREATE INDEX idx_fe_created     ON finance_entries (date_entree)",        "finance_entries.date_entree"],
    // devis — ORDER BY / filtre date
    ["CREATE INDEX idx_dev_created    ON devis (created_at)",                  "devis.created_at"],
    // livraisons_ventes — ORDER BY / filtre date
    ["CREATE INDEX idx_liv_created    ON livraisons_ventes (created_at)",      "livraisons_ventes.created_at"],
    // orders — recherche par téléphone (suivi commande public)
    ["CREATE INDEX idx_ord_telephone  ON orders (telephone)",                  "orders.telephone"],
  ];
  for (const [sql, label] of indexes) {
    try {
      await db.execute(sql);
      console.log(`[indexes] OK: ${label}`);
    } catch (e) {
      // ER_DUP_KEYNAME = index already exists under a different name — safe to ignore
      const code = (e as { code?: string }).code;
      if (code !== "ER_DUP_KEYNAME") console.warn(`[indexes] ${label}:`, (e as Error).message);
    }
  }
}

// ─── TOMBOLA ──────────────────────────────────────────────────────────────────

export interface TombolaSession {
  id: number;
  nom: string;
  statut: "draft" | "active" | "termine";
  min_montant: number;
  min_participants: number;
  prize_description: string | null;
  winner_facture_id: number | null;
  winner_nom: string | null;
  winner_tel: string | null;
  winner_montant: number | null;
  winner_reference: string | null;
  notifie: boolean;
  created_at: string;
  launched_at: string | null;
  completed_at: string | null;
}

export interface TombolaParticipant {
  facture_id: number;
  reference: string;
  client_nom: string;
  client_tel: string | null;
  total: number;
  created_at: string;
}

function mapTombolaRow(r: mysql.RowDataPacket): TombolaSession {
  return {
    id:                Number(r.id),
    nom:               String(r.nom),
    statut:            r.statut as TombolaSession["statut"],
    min_montant:       Number(r.min_montant),
    min_participants:  Number(r.min_participants),
    prize_description: r.prize_description ?? null,
    winner_facture_id: r.winner_facture_id ? Number(r.winner_facture_id) : null,
    winner_nom:        r.winner_nom ?? null,
    winner_tel:        r.winner_tel ?? null,
    winner_montant:    r.winner_montant != null ? Number(r.winner_montant) : null,
    winner_reference:  r.winner_reference ?? null,
    notifie:           Boolean(r.notifie),
    created_at:        String(r.created_at),
    launched_at:       r.launched_at ? String(r.launched_at) : null,
    completed_at:      r.completed_at ? String(r.completed_at) : null,
  };
}

export async function ensureTombolaTable(): Promise<void> {
  return runOnce("tombola", async () => {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS tombola_sessions (
        id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        nom              VARCHAR(150) NOT NULL,
        statut           ENUM('draft','active','termine') NOT NULL DEFAULT 'draft',
        min_montant      DECIMAL(10,2) NOT NULL DEFAULT 50000,
        min_participants INT UNSIGNED NOT NULL DEFAULT 10,
        prize_description TEXT NULL,
        winner_facture_id INT UNSIGNED NULL,
        winner_nom       VARCHAR(150) NULL,
        winner_tel       VARCHAR(30)  NULL,
        winner_montant   DECIMAL(10,2) NULL,
        winner_reference VARCHAR(50)  NULL,
        notifie          TINYINT(1) NOT NULL DEFAULT 0,
        created_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        launched_at      TIMESTAMP NULL,
        completed_at     TIMESTAMP NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  });
}

export async function listTombolaSessions(): Promise<TombolaSession[]> {
  await ensureTombolaTable();
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT * FROM tombola_sessions ORDER BY created_at DESC`
  );
  return rows.map(mapTombolaRow);
}

export async function getTombolaSession(id: number): Promise<TombolaSession | null> {
  await ensureTombolaTable();
  const [[row]] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT * FROM tombola_sessions WHERE id = ?`, [id]
  );
  if (!row) return null;
  return mapTombolaRow(row);
}

export async function createTombolaSession(data: {
  nom: string;
  min_montant: number;
  min_participants: number;
  prize_description?: string | null;
}): Promise<number> {
  await ensureTombolaTable();
  const [result] = await db.execute<mysql.ResultSetHeader>(
    `INSERT INTO tombola_sessions (nom, min_montant, min_participants, prize_description)
     VALUES (?, ?, ?, ?)`,
    [data.nom, data.min_montant, data.min_participants, data.prize_description ?? null]
  );
  return result.insertId;
}

export async function updateTombolaSession(id: number, data: {
  nom?: string;
  statut?: "draft" | "active" | "termine";
  min_montant?: number;
  min_participants?: number;
  prize_description?: string | null;
}): Promise<void> {
  const entries = Object.entries(data).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return;
  const fields = entries.map(([k]) => `${k} = ?`).join(", ");
  const values = [...entries.map(([, v]) => v), id];
  await db.execute(`UPDATE tombola_sessions SET ${fields} WHERE id = ?`, values);
}

export async function deleteTombolaSession(id: number): Promise<void> {
  await db.execute(
    `DELETE FROM tombola_sessions WHERE id = ? AND statut = 'draft'`, [id]
  );
}

export async function getTombolaParticipants(minMontant: number): Promise<TombolaParticipant[]> {
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT id AS facture_id, reference, client_nom, client_tel, total, created_at
     FROM factures
     WHERE statut_paiement = 'paye_total' AND total >= ?
     ORDER BY created_at DESC`,
    [minMontant]
  );
  return rows.map(r => ({
    facture_id: Number(r.facture_id),
    reference:  String(r.reference),
    client_nom: String(r.client_nom),
    client_tel: r.client_tel ?? null,
    total:      Number(r.total),
    created_at: String(r.created_at),
  }));
}

export async function spinTombola(sessionId: number, winnerFactureId: number): Promise<void> {
  const [[row]] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT client_nom, client_tel, total, reference FROM factures WHERE id = ?`,
    [winnerFactureId]
  );
  if (!row) throw new Error("Facture introuvable");
  await db.execute(
    `UPDATE tombola_sessions
     SET statut = 'termine', winner_facture_id = ?, winner_nom = ?, winner_tel = ?,
         winner_montant = ?, winner_reference = ?, completed_at = NOW()
     WHERE id = ? AND statut IN ('draft','active')`,
    [winnerFactureId, row.client_nom, row.client_tel ?? null,
     row.total, row.reference, sessionId]
  );
}

export async function markTombolaNotified(sessionId: number): Promise<void> {
  await db.execute(`UPDATE tombola_sessions SET notifie = 1 WHERE id = ?`, [sessionId]);
}

// ── Migration: fix old MM orders stuck in pending + fix premature paye_total ──
export async function fixPendingMmOrders(): Promise<void> {
  try {
    // 1. Fix orders stuck in pending (confirm_mm bug: status wasn't updated)
    const [result] = await db.execute<mysql.ResultSetHeader>(
      `UPDATE orders
       SET status = 'confirmed'
       WHERE payment_mode IN ('moov_direct', 'yas_direct')
         AND statut_paiement = 'paye'
         AND status = 'pending'`
    );
    if (result.affectedRows > 0) {
      console.log(`[backend] fixPendingMmOrders: confirmed ${result.affectedRows} stuck orders`);
    }

    // 2. Downgrade old factures set to paye_total before delivery (old confirm_mm bug)
    await db.execute(
      `UPDATE factures f
       JOIN orders o ON o.id = f.order_id
       SET f.statut_paiement = 'paye'
       WHERE o.payment_mode IN ('moov_direct', 'yas_direct')
         AND o.statut_paiement = 'paye'
         AND o.status NOT IN ('delivered', 'livree', 'livrée', 'livre', 'livré')
         AND f.statut_paiement = 'paye_total'`
    ).catch(() => {});

    // 3. Ensure confirmed MM orders have a facture marked as 'paye' (if still non_paye)
    await db.execute(
      `UPDATE factures f
       JOIN orders o ON o.id = f.order_id
       SET f.statut_paiement = 'paye'
       WHERE o.payment_mode IN ('moov_direct', 'yas_direct')
         AND o.statut_paiement = 'paye'
         AND o.status IN ('confirmed', 'shipped')
         AND f.statut_paiement = 'non_paye'`
    ).catch(() => {});

  } catch (e) {
    console.error("[backend] fixPendingMmOrders failed:", e);
  }
}

export async function backfillEntrepotBoutiqueFinance(): Promise<{ updated: number; skipped: number }> {
  let updated = 0;
  let skipped = 0;

  // Only boutique ventes (not site_order), already paid
  const [factures] = await db.query<mysql.RowDataPacket[]>(
    `SELECT id, reference, items, total, montant_acompte, statut_paiement
     FROM factures
     WHERE (source IS NULL OR source != 'site_order')
       AND statut_paiement IN ('paye_total', 'acompte', 'paye')`
  );

  for (const f of factures as mysql.RowDataPacket[]) {
    try {
      const items: { produit_id?: number; qty?: number; quantite?: number }[] =
        typeof f.items === "string" ? JSON.parse(f.items) : (f.items ?? []);
      const produitIds = items.map(i => Number(i.produit_id)).filter(Boolean);
      if (!produitIds.length) { skipped++; continue; }

      const placeholders = produitIds.map(() => "?").join(",");
      const [eRows] = await db.query<mysql.RowDataPacket[]>(
        `SELECT id, prix_entrepot FROM produits WHERE id IN (${placeholders}) AND entrepot_id IS NOT NULL AND prix_entrepot IS NOT NULL`,
        produitIds
      );
      if (!(eRows as mysql.RowDataPacket[]).length) { skipped++; continue; }

      const eMap = new Map<number, number>();
      for (const r of eRows as mysql.RowDataPacket[]) eMap.set(Number(r.id), Number(r.prix_entrepot));

      let coutEntrepot = 0;
      for (const item of items) {
        const pe = eMap.get(Number(item.produit_id));
        if (pe != null) coutEntrepot += pe * Number(item.qty ?? item.quantite ?? 1);
      }
      if (coutEntrepot <= 0) { skipped++; continue; }

      const brut = f.statut_paiement === "acompte"
        ? Number(f.montant_acompte ?? 0)
        : Number(f.total ?? 0);
      const montantCorrige = Math.max(0, brut - coutEntrepot);

      // Update finance entry — skip already-adjusted entries
      await db.execute(
        `UPDATE finance_entries
         SET montant = ?,
             description = CONCAT(description, ' (marge nette, coût entrepôt ${coutEntrepot} FCFA déduit)')
         WHERE description LIKE ?
           AND description NOT LIKE '%marge nette%'
         LIMIT 1`,
        [montantCorrige, `%${f.reference}%`]
      );
      updated++;
    } catch {
      skipped++;
    }
  }

  return { updated, skipped };
}
