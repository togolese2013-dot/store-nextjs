import type mysql from "mysql2/promise";
import { db } from "./db";
import { financeEntrieCols } from "./admin-db";
import type { FinanceEntry } from "./admin-db";
import { ensureCloturesSchema } from "./clotures";
import { SANS_CATEGORIE } from "./finance-categories";

// Reads of the finance page: entries typed by hand and figures of the month.

export type FinanceListType = "depense" | "rentree" | "transfert";

export interface FinanceQuery {
  type?:        FinanceListType;
  search?:      string;
  du?:          string; // YYYY-MM-DD
  au?:          string;
  compte?:      string;
  categorie?:   string;
  utilisateur?: string;
  /** One till only: a team member, or null for the main one */
  caisse?:      number | null;
  limit:        number;
  offset:       number;
}

export interface FinanceMois {
  entrees:            number;
  depenses:           number;
  entrees_precedent:  number; // previous month, up to the same day
  depenses_precedent: number;
  /** From the 1st of the month to today */
  jours:              { jour: string; entrees: number; depenses: number }[];
  derniere_cloture:   string | null;
}

// tmoney is the former name of Mix by Yas
const COMPTE_SQL = "IF(f.mode_paiement = 'tmoney', 'mix_by_yas', COALESCE(f.mode_paiement, 'especes'))";
const DEST_SQL   = "IF(f.compte_destination = 'tmoney', 'mix_by_yas', f.compte_destination)";
const NOM_SQL    = "COALESCE(f.admin_nom, au.nom, u.nom)";
const FROM_SQL   = `FROM finance_entries f
  LEFT JOIN admin_users au ON au.id = f.admin_id
  LEFT JOIN utilisateurs u ON u.id = f.admin_id`;

/** Sales feed the register themselves: they are never listed here. */
export async function listFinance(query: FinanceQuery): Promise<{ items: FinanceEntry[]; total: number; montant: number }> {
  await financeEntrieCols(); // ensure columns exist
  const conditions = [query.type ? "f.type = ?" : "f.type != 'vente'"];
  const params: (string | number)[] = query.type ? [query.type] : [];
  const add = (sql: string, ...values: string[]) => { conditions.push(sql); params.push(...values); };

  if (query.du)          add("f.date_entree >= ?", query.du);
  if (query.au)          add("f.date_entree <= ?", query.au);
  if (query.compte)      add(`(${COMPTE_SQL} = ? OR (f.type = 'transfert' AND ${DEST_SQL} = ?))`, query.compte, query.compte);
  if (query.utilisateur) add(`${NOM_SQL} = ?`, query.utilisateur);
  if (query.categorie === SANS_CATEGORIE) add("COALESCE(f.categorie, '') = ''");
  else if (query.categorie)               add("f.categorie = ?", query.categorie);
  if (query.caisse === null) add("f.caisse_id IS NULL");
  else if (query.caisse)     { conditions.push("f.caisse_id = ?"); params.push(query.caisse); }
  if (query.search) {
    const like = `%${query.search.replace(/[\\%_]/g, "\\$&")}%`;
    add("(f.description LIKE ? OR f.categorie LIKE ? OR f.reference LIKE ?)", like, like, like);
  }

  const where = `WHERE ${conditions.join(" AND ")}`;
  const [[rows], [[sums]]] = await Promise.all([
    db.query<mysql.RowDataPacket[]>(
      `SELECT f.*, ${NOM_SQL} AS admin_nom ${FROM_SQL} ${where}
       ORDER BY f.date_entree DESC, f.id DESC LIMIT ${Number(query.limit)} OFFSET ${Number(query.offset)}`, params
    ),
    db.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS total, COALESCE(SUM(f.montant), 0) AS montant ${FROM_SQL} ${where}`, params),
  ]);
  return {
    items:   rows.map(r => ({ ...r, montant: Number(r.montant) })) as unknown as FinanceEntry[],
    total:   Number(sums.total),
    montant: Number(sums.montant),
  };
}

/** People who typed at least one entry, for the filter. */
export async function getFinanceUtilisateurs(): Promise<string[]> {
  await financeEntrieCols();
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT DISTINCT ${NOM_SQL} AS nom ${FROM_SQL} WHERE f.type != 'vente' AND ${NOM_SQL} IS NOT NULL ORDER BY nom`
  );
  return rows.map(r => String(r.nom));
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10); // Lomé is on UTC all year

export async function getFinanceMois(): Promise<FinanceMois> {
  await ensureCloturesSchema();
  const now   = new Date();
  const [year, month, today] = [now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()];
  const debut = isoDay(new Date(Date.UTC(year, month, 1)));
  // Same day of the previous month, or its last day when it is shorter
  const lastDay        = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const debutPrecedent = isoDay(new Date(Date.UTC(year, month - 1, 1)));
  const finPrecedent   = isoDay(new Date(Date.UTC(year, month - 1, Math.min(today, lastDay))));

  const [[rows], [clotures]] = await Promise.all([
    db.query<mysql.RowDataPacket[]>(
      `SELECT DATE_FORMAT(date_entree, '%Y-%m-%d') AS jour,
              SUM(IF(type IN ('caisse', 'rentree', 'vente'), montant, 0)) AS entrees,
              SUM(IF(type = 'depense', montant, 0)) AS depenses
       FROM finance_entries
       WHERE date_entree BETWEEN ? AND ? OR date_entree BETWEEN ? AND ?
       GROUP BY date_entree`,
      [debut, isoDay(now), debutPrecedent, finPrecedent]
    ),
    db.query<mysql.RowDataPacket[]>("SELECT created_at FROM caisse_clotures WHERE caisse_id IS NULL ORDER BY id DESC LIMIT 1"),
  ]);

  const byDay = new Map(rows.map(r => [String(r.jour), { entrees: Number(r.entrees), depenses: Number(r.depenses) }]));
  const jours = Array.from({ length: today }, (_, i) => {
    const jour = isoDay(new Date(Date.UTC(year, month, i + 1)));
    return { jour, ...(byDay.get(jour) ?? { entrees: 0, depenses: 0 }) };
  });
  const before = [...byDay].filter(([jour]) => jour < debut).map(([, v]) => v);
  const sum = (list: { entrees: number; depenses: number }[], key: "entrees" | "depenses") => list.reduce((s, v) => s + v[key], 0);

  return {
    entrees:            sum(jours, "entrees"),
    depenses:           sum(jours, "depenses"),
    entrees_precedent:  sum(before, "entrees"),
    depenses_precedent: sum(before, "depenses"),
    jours,
    derniere_cloture:   clotures[0]?.created_at ? new Date(clotures[0].created_at).toISOString() : null,
  };
}
