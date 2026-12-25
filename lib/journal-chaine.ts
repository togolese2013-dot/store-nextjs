import { createHash } from "crypto";
import type mysql from "mysql2/promise";
import { db } from "./db";

// Each line of the history carries a fingerprint made from its content and from the fingerprint
// of the line before: changing or removing one breaks every following link. The database itself
// refuses changes once scripts/journal-verrou.sql has been run by its administrator.

/** Columns covered by the fingerprint, in this order. Never change a list: old lines would no longer match. */
const COLONNES = {
  journal_actions: ["created_at", "compte", "auteur_id", "auteur_nom", "domaine", "action", "cible", "details"],
  security_logs:   ["created_at", "action", "username", "ip", "user_agent", "details"],
} as const;
export type TableChaine = keyof typeof COLONNES;
type Valeur = string | number | null;

const ORIGINE = "0".repeat(64);
const DATE    = "'%Y-%m-%d %H:%i:%s'";
const LOT     = 2000;

/** MySQL rewrites the spaces of a JSON column */
const normaliser = (table: TableChaine, colonne: string, valeur: unknown) =>
  table === "journal_actions" && colonne === "details" && valeur !== null ? JSON.stringify(typeof valeur === "string" ? JSON.parse(valeur) : valeur) : valeur === null ? null : String(valeur);

function empreinte(table: TableChaine, precedente: string, ligne: Record<string, unknown>): string {
  return createHash("sha256").update(precedente + JSON.stringify(COLONNES[table].map(c => normaliser(table, c, ligne[c] ?? null)))).digest("hex");
}

/** What a column can hold: a character cut in half would come back different */
export const couper = (texte: string, max: number) => Buffer.from(texte.slice(0, max), "utf8").toString("utf8");

/** One writer at a time, so that two lines never follow the same one. */
async function enchainer<T>(table: TableChaine, run: (conn: mysql.PoolConnection) => Promise<T>): Promise<T> {
  const conn = await db.getConnection();
  const nom  = `chaine_${table}`;
  let   pris = false;
  try {
    const [[lock]] = await conn.query<mysql.RowDataPacket[]>("SELECT GET_LOCK(?, 15) AS ok", [nom]);
    pris = Number(lock.ok) === 1;
    if (!pris) throw new Error(`${table}: the previous line is still being written`);
    return await run(conn);
  } finally {
    if (pris) await conn.query("SELECT RELEASE_LOCK(?)", [nom]).catch(() => {});
    conn.release();
  }
}

export async function ajouterLigne(table: TableChaine, valeurs: Record<string, Valeur>): Promise<void> {
  await enchainer(table, async conn => {
    const [[now]]      = await conn.query<mysql.RowDataPacket[]>(`SELECT DATE_FORMAT(NOW(), ${DATE}) AS date`);
    const [[derniere]] = await conn.query<mysql.RowDataPacket[]>(`SELECT empreinte FROM ${table} ORDER BY id DESC LIMIT 1`);
    const ligne: Record<string, Valeur> = { ...valeurs, created_at: now.date };
    const colonnes = COLONNES[table];
    await conn.execute(
      `INSERT INTO ${table} (${colonnes.join(", ")}, empreinte) VALUES (${colonnes.map(() => "?").join(", ")}, ?)`,
      [...colonnes.map(c => ligne[c] ?? null), empreinte(table, derniere?.empreinte ?? ORIGINE, ligne)]);
  });
}

const lireLot = (conn: mysql.Pool | mysql.PoolConnection, table: TableChaine, apres: number) => conn.query<mysql.RowDataPacket[]>(
  `SELECT id, empreinte, ${COLONNES[table].map(c => c === "created_at" ? `DATE_FORMAT(created_at, ${DATE}) AS created_at` : c === "details" ? "CAST(details AS CHAR) AS details" : c).join(", ")}
   FROM ${table} WHERE id > ? ORDER BY id LIMIT ${LOT}`, [apres]);

/** Adds the column, then links the lines written before it existed: once, all together or not at all. */
export async function preparerChaine(table: TableChaine): Promise<void> {
  try {
    await db.execute(`ALTER TABLE ${table} ADD COLUMN empreinte CHAR(64) NULL`);
  } catch (err) {
    if ((err as { code?: string }).code !== "ER_DUP_FIELDNAME") throw err;
  }
  const commencee = async (conn: mysql.Pool | mysql.PoolConnection) =>
    (await conn.query<mysql.RowDataPacket[]>(`SELECT 1 FROM ${table} WHERE empreinte IS NOT NULL LIMIT 1`))[0].length > 0;
  if (await commencee(db)) return;
  await enchainer(table, async conn => {
    if (await commencee(conn)) return;
    await conn.beginTransaction();
    try {
      let precedente = ORIGINE, dernier = 0;
      for (;;) {
        const [lignes] = await lireLot(conn, table, dernier);
        for (const ligne of lignes) {
          precedente = empreinte(table, precedente, ligne);
          await conn.execute(`UPDATE ${table} SET empreinte = ? WHERE id = ?`, [precedente, ligne.id]);
          dernier = Number(ligne.id);
        }
        if (lignes.length < LOT) break;
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    }
  });
}

export interface EtatChaine {
  lignes:  number;
  /** First line that no longer matches: it, or the one before, was changed or removed */
  rupture: { date: string } | null;
  /** The database refuses to change or delete these lines */
  verrou:  boolean;
}

export async function verifierChaine(table: TableChaine): Promise<EtatChaine> {
  const [triggers] = await db.query<mysql.RowDataPacket[]>(
    `SELECT EVENT_MANIPULATION AS evenement FROM information_schema.TRIGGERS
     WHERE TRIGGER_SCHEMA = DATABASE() AND EVENT_OBJECT_TABLE = ? AND ACTION_TIMING = 'BEFORE' AND ACTION_STATEMENT LIKE '%SIGNAL SQLSTATE%'`, [table]);
  const verrou = ["UPDATE", "DELETE"].every(e => triggers.some(t => t.evenement === e));
  let precedente = ORIGINE, dernier = 0, lignes = 0;
  for (;;) {
    const [lot] = await lireLot(db, table, dernier);
    for (const ligne of lot) {
      const attendue = empreinte(table, precedente, ligne);
      if (ligne.empreinte !== attendue) return { lignes, rupture: { date: `${String(ligne.created_at).replace(" ", "T")}Z` }, verrou };
      precedente = attendue; dernier = Number(ligne.id); lignes++;
    }
    if (lot.length < LOT) return { lignes, rupture: null, verrou };
  }
}
