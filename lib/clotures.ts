import type mysql from "mysql2/promise";
import { db } from "./db";
import { financeEntrieCols } from "./admin-db";
import { CreanceError, inTransaction } from "./creances";

// End-of-day cash count. A closing compares what was counted with the balance of the cash
// register; it never writes to finance_entries and is never modified afterwards.

export const CLOTURE_MODES = ["especes", "mix_by_yas", "moov_money", "virement_bancaire"] as const;
export type ClotureMode = typeof CLOTURE_MODES[number];
export type Montants = Record<ClotureMode, number>;

export interface Cloture {
  id:         number;
  created_at: string;
  admin_nom:  string;
  motif:      string | null;
  attendu:    Montants;
  compte:     Montants;
  modifiee:   boolean; // an entry recorded before this closing was changed or deleted since
}

const HISTORIQUE_LIMIT = 60;

// ─── Schema ───────────────────────────────────────────────────────────────────

let schemaReady: Promise<void> | null = null;

export function ensureCloturesSchema(): Promise<void> {
  schemaReady ??= createSchema().catch(err => { schemaReady = null; throw err; });
  return schemaReady;
}

async function createSchema(): Promise<void> {
  await financeEntrieCols();
  await db.execute(`
    CREATE TABLE IF NOT EXISTS caisse_clotures (
      id            INT AUTO_INCREMENT PRIMARY KEY,
      created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
      admin_id      INT          NULL,
      admin_nom     VARCHAR(150) NOT NULL,
      motif         VARCHAR(500) NULL,
      last_entry_id INT          NOT NULL
    )
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS caisse_cloture_montants (
      cloture_id INT           NOT NULL,
      mode       VARCHAR(30)   NOT NULL,
      attendu    DECIMAL(15,2) NOT NULL,
      compte     DECIMAL(15,2) NOT NULL,
      PRIMARY KEY (cloture_id, mode),
      FOREIGN KEY (cloture_id) REFERENCES caisse_clotures(id) ON DELETE CASCADE
    )
  `);
  // Till counted: a team member, or NULL for the main till and the shared accounts
  try {
    await db.execute("ALTER TABLE caisse_clotures ADD COLUMN caisse_id INT NULL, ADD INDEX idx_cc_caisse (caisse_id)");
  } catch (err) {
    if ((err as { code?: string }).code !== "ER_DUP_FIELDNAME") throw err;
  }
}

// ─── Balances ─────────────────────────────────────────────────────────────────

/**
 * Every movement as (id, day, till, mode, signed amount); a transfer counts once per account.
 * Only cash belongs to a seller's till: the other accounts are shared, so their till is NULL.
 * A handover is a transfer from cash to cash: out of the seller's till, into the main one.
 * `caisse_destination` is the seller who receives cash from the main till or a shared account.
 * Any other transfer to cash fills the till of the person who made it.
 */
export const MOUVEMENTS_SQL = `
  SELECT id, date_entree, IF(COALESCE(mode_paiement, 'especes') = 'especes', caisse_id, NULL) AS caisse,
         IF(mode_paiement = 'tmoney', 'mix_by_yas', COALESCE(mode_paiement, 'especes')) AS mode,
         IF(type IN ('caisse', 'rentree', 'vente'), montant, -montant) AS montant
  FROM finance_entries
  UNION ALL
  SELECT id, date_entree,
         IF(compte_destination = 'especes', COALESCE(caisse_destination, IF(COALESCE(mode_paiement, 'especes') != 'especes', caisse_id, NULL)), NULL),
         IF(compte_destination = 'tmoney', 'mix_by_yas', compte_destination), montant
  FROM finance_entries WHERE type = 'transfert' AND compte_destination IS NOT NULL`;

export const emptyMontants = (): Montants => ({ especes: 0, mix_by_yas: 0, moov_money: 0, virement_bancaire: 0 });

const isMode = (mode: unknown): mode is ClotureMode => CLOTURE_MODES.includes(mode as ClotureMode);

export async function getAttendu(caisse: number | null, executor: Pick<mysql.Connection, "query"> = db): Promise<Montants> {
  const [rows] = await executor.query<mysql.RowDataPacket[]>(
    `SELECT mode, SUM(montant) AS total FROM (${MOUVEMENTS_SQL}) m WHERE caisse <=> ? GROUP BY mode`, [caisse]
  );
  const attendu = emptyMontants();
  for (const r of rows) if (isMode(r.mode)) attendu[r.mode] = Number(r.total);
  return attendu;
}

const same = (a: Montants, b: Montants) => CLOTURE_MODES.every(m => Math.abs(a[m] - b[m]) < 0.01);

// ─── Reads ────────────────────────────────────────────────────────────────────

export async function getClotures(caisse: number | null = null): Promise<{ attendu: Montants; clotures: Cloture[] }> {
  await ensureCloturesSchema();
  const recent = `SELECT * FROM caisse_clotures WHERE caisse_id <=> ? ORDER BY id DESC LIMIT ${HISTORIQUE_LIMIT}`;
  const [attendu, [rows], [montants], [recalcul]] = await Promise.all([
    getAttendu(caisse),
    db.query<mysql.RowDataPacket[]>(recent, [caisse]),
    db.query<mysql.RowDataPacket[]>(`SELECT m.* FROM caisse_cloture_montants m JOIN (${recent}) c ON c.id = m.cloture_id`, [caisse]),
    // Balance today of the entries that existed at closing time: differs if one was changed since
    db.query<mysql.RowDataPacket[]>(
      `SELECT c.id, m.mode, SUM(m.montant) AS total
       FROM (${recent}) c JOIN (${MOUVEMENTS_SQL}) m ON m.id <= c.last_entry_id AND m.caisse <=> c.caisse_id
       GROUP BY c.id, m.mode`, [caisse]
    ),
  ]);

  const byId = (source: mysql.RowDataPacket[], idKey: string, valueKey: string, id: number) => {
    const result = emptyMontants();
    for (const r of source) if (r[idKey] === id && isMode(r.mode)) result[r.mode] = Number(r[valueKey]);
    return result;
  };
  return {
    attendu,
    clotures: rows.map(r => {
      const id    = Number(r.id);
      const prevu = byId(montants, "cloture_id", "attendu", id);
      return {
        id,
        created_at: r.created_at,
        admin_nom:  r.admin_nom,
        motif:      r.motif,
        attendu:    prevu,
        compte:     byId(montants, "cloture_id", "compte", id),
        modifiee:   !same(prevu, byId(recalcul, "id", "total", id)),
      };
    }),
  };
}

// ─── Write ────────────────────────────────────────────────────────────────────

/** `attendu` is the balance shown on screen: refused if the register moved while counting. */
export async function cloturer(
  data: { compte: Montants; attendu: Montants; motif: string }, actor: { id: number | null; nom: string },
  caisse: number | null = null
): Promise<number> {
  await ensureCloturesSchema();
  return inTransaction(async conn => {
    // One snapshot for both reads: the balance and the last entry it includes
    const [[last]] = await conn.query<mysql.RowDataPacket[]>("SELECT COALESCE(MAX(id), 0) AS id FROM finance_entries");
    const attendu  = await getAttendu(caisse, conn);
    if (!same(attendu, data.attendu)) {
      throw new CreanceError("La caisse vient de changer. Vérifiez les nouveaux montants attendus.", 409);
    }
    if (!same(attendu, data.compte) && !data.motif) {
      throw new CreanceError("Indiquez le motif de l'écart.");
    }
    const [result] = await conn.execute<mysql.ResultSetHeader>(
      "INSERT INTO caisse_clotures (admin_id, admin_nom, motif, last_entry_id, caisse_id) VALUES (?,?,?,?,?)",
      [actor.id, actor.nom, data.motif || null, last.id, caisse]
    );
    await conn.query(
      "INSERT INTO caisse_cloture_montants (cloture_id, mode, attendu, compte) VALUES ?",
      [CLOTURE_MODES.filter(m => caisse === null || m === "especes").map(m => [result.insertId, m, attendu[m], data.compte[m]])]
    );
    return result.insertId;
  });
}
