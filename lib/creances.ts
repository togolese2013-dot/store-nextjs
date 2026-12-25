import type mysql from "mysql2/promise";
import { db } from "./db";
import { caisseOf } from "./caisse-acces";
import {
  createFinanceEntry, ensureFacturePaiementsTable, financeEntrieCols, invalidateVentesStats, phoneKey,
} from "./admin-db";

// ─── Types ────────────────────────────────────────────────────────────────────

export type RelanceEtape = "J-2" | "J" | "J+3" | "J+7";
export type RelanceKind  = "rappel" | "retard";

export interface Creance {
  id:              number;
  reference:       string;
  client_nom:      string;
  client_tel:      string | null;
  total:           number;
  paye:            number;
  reste:           number;
  date_vente:      string;         // YYYY-MM-DD
  date_echeance:   string | null;  // YYYY-MM-DD
  jours:           number | null;  // days until due date, negative when late
  mode_paiement:   string | null;
  derniere_relance: { statut: string; canal: string; date: string } | null;
}

/** One WhatsApp reminder, covering every relevant invoice of a client. */
export interface RelanceProposee {
  facture_id:   number;   // invoice used to address the client in the API
  facture_ids:  number[];
  client_nom:   string;
  telephone:    string;
  montant:      number;
  kind:         RelanceKind;
  message:      string;
  body_params:  string[]; // [name, amount, due date(s), invoice reference(s)]
  a_faire:      boolean;  // a J-2 / J / J+3 / J+7 step is reached and not sent yet
  deja_relance: boolean;  // already contacted today
}

export interface CreancesData {
  creances: Creance[];
  relances: RelanceProposee[];
  totaux: {
    du:            number;
    en_retard:     number;
    aujourdhui:    number;
    sans_echeance: number;
    clients:       number;
  };
}

export interface HistoriqueEntry {
  type:    "relance" | "report" | "paiement";
  date:    string;
  auteur:  string | null;
  montant: number | null;
  statut:  string | null;
  detail:  string | null;
}

/** Business rule violation, safe to show to the user. */
export class CreanceError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

// ─── Schema ───────────────────────────────────────────────────────────────────

let schemaReady: Promise<void> | null = null;

export function ensureCreancesSchema(): Promise<void> {
  schemaReady ??= createSchema().catch(err => { schemaReady = null; throw err; });
  return schemaReady;
}

async function createSchema(): Promise<void> {
  // Both may run ALTER/CREATE statements: do it here, never inside a payment transaction.
  await Promise.all([ensureFacturePaiementsTable(), financeEntrieCols()]);
  try {
    await db.execute("ALTER TABLE factures ADD COLUMN date_echeance DATE NULL");
  } catch (err) {
    if ((err as { code?: string }).code !== "ER_DUP_FIELDNAME") throw err;
  }
  await db.execute(`
    CREATE TABLE IF NOT EXISTS facture_relances (
      id                INT AUTO_INCREMENT PRIMARY KEY,
      facture_id        INT          NOT NULL,
      type              VARCHAR(20)  NOT NULL,
      etape             VARCHAR(10)  NULL,
      echeance          DATE         NULL,
      nouvelle_echeance DATE         NULL,
      canal             VARCHAR(10)  NULL,
      statut            VARCHAR(20)  NULL,
      tel_key           VARCHAR(8)   NULL,
      montant           DECIMAL(12,2) NULL,
      message           TEXT         NULL,
      erreur            VARCHAR(500) NULL,
      wa_message_id     VARCHAR(191) NULL,
      admin_nom         VARCHAR(150) NULL,
      created_at        TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_fr_facture (facture_id),
      INDEX idx_fr_tel     (tel_key, created_at),
      INDEX idx_fr_wa      (wa_message_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;

/** Validates a YYYY-MM-DD date that is not in the past (Togo runs on UTC). */
export function parseEcheance(value: unknown): string {
  const raw  = typeof value === "string" ? value : "";
  const date = new Date(`${raw}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw) {
    throw new CreanceError("Date d'échéance invalide.");
  }
  const today = new Date().toISOString().slice(0, 10);
  if (raw < today) throw new CreanceError("L'échéance ne peut pas être dans le passé.");
  if (date.getTime() - Date.parse(today) > 730 * DAY_MS) throw new CreanceError("Échéance trop lointaine (2 ans maximum).");
  return raw;
}

/** Rejects missing numbers and placeholders such as 88888888. */
export function isReachablePhone(telephone: string | null): boolean {
  const key = phoneKey(telephone);
  return key.length === 8 && !/^(\d)\1{7}$/.test(key);
}

function etapeFor(jours: number): RelanceEtape | null {
  if (jours <= -7) return "J+7";
  if (jours <= -3) return "J+3";
  if (jours <= 0)  return "J";
  if (jours <= 2)  return "J-2";
  return null;
}

const fmtMontant = (n: number) => `${new Intl.NumberFormat("fr-FR").format(n).replace(/\s/g, " ")} FCFA`;
const fmtDate    = (d: string) => d.split("-").reverse().join("/");

function joinList(values: string[]): string {
  const unique = [...new Set(values)];
  return unique.length < 2 ? unique.join("") : `${unique.slice(0, -1).join(", ")} et ${unique[unique.length - 1]}`;
}

function buildMessage(kind: RelanceKind, [nom, montant, dates, refs]: string[]): string {
  return kind === "rappel"
    ? `Bonjour ${nom}, petit rappel de Togolese Shop : un solde de ${montant} est à régler pour le ${dates} (facture ${refs}). Merci de votre confiance.`
    : `Bonjour ${nom}, sauf erreur de notre part, un solde de ${montant} était à régler le ${dates} (facture ${refs}). Merci de nous contacter pour convenir du règlement.`;
}

// ─── Reads ────────────────────────────────────────────────────────────────────

// Same payment rule as the client balances in admin-db (CLIENT_FACTURES_SQL).
// Website orders are left out: they are collected through the order workflow.
const OPEN_WHERE_SQL = `f.statut NOT IN ('annule', 'paye')
  AND COALESCE(f.statut_paiement, 'non_paye') NOT IN ('paye', 'paye_total')
  AND COALESCE(f.source, '') <> 'site_order'`;

export const PAYE_SQL = `COALESCE(
  NULLIF((SELECT SUM(fp.montant) FROM facture_paiements fp WHERE fp.facture_id = f.id), 0),
  CASE WHEN f.statut_paiement = 'acompte' THEN f.montant_acompte END, 0)`;

async function listOpen(): Promise<Creance[]> {
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT f.id, f.reference, f.client_nom, f.client_tel, f.total, f.mode_paiement, ${PAYE_SQL} AS paye,
            DATE_FORMAT(f.created_at, '%Y-%m-%d')    AS date_vente,
            DATE_FORMAT(f.date_echeance, '%Y-%m-%d') AS date_echeance,
            DATEDIFF(f.date_echeance, CURDATE())     AS jours,
            r.statut AS r_statut, r.canal AS r_canal, r.created_at AS r_date
     FROM factures f
     LEFT JOIN facture_relances r ON r.id = (
       SELECT MAX(x.id) FROM facture_relances x WHERE x.facture_id = f.id AND x.type = 'relance')
     WHERE ${OPEN_WHERE_SQL}
     ORDER BY f.date_echeance IS NULL, f.date_echeance, f.id`
  );
  return rows
    .map(r => ({
      id:            Number(r.id),
      reference:     r.reference as string,
      client_nom:    r.client_nom as string,
      client_tel:    r.client_tel as string | null,
      total:         Number(r.total),
      paye:          Number(r.paye),
      reste:         Math.max(0, Number(r.total) - Number(r.paye)),
      date_vente:    r.date_vente as string,
      date_echeance: r.date_echeance as string | null,
      jours:         r.jours === null ? null : Number(r.jours),
      mode_paiement: r.mode_paiement as string | null,
      derniere_relance: r.r_date
        ? { statut: r.r_statut as string, canal: r.r_canal as string, date: new Date(r.r_date).toISOString() }
        : null,
    }))
    .filter(c => c.reste > 0);
}

async function buildRelances(creances: Creance[]): Promise<RelanceProposee[]> {
  const byPhone = new Map<string, Creance[]>();
  for (const c of creances) {
    if (c.jours === null || !isReachablePhone(c.client_tel)) continue;
    const key = phoneKey(c.client_tel);
    byPhone.set(key, [...(byPhone.get(key) ?? []), c]);
  }
  if (byPhone.size === 0) return [];

  // A failed attempt does not count: the client was not reached.
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT facture_id, etape, DATE_FORMAT(echeance, '%Y-%m-%d') AS echeance, tel_key,
            DATE(created_at) = CURDATE() AS today
     FROM facture_relances
     WHERE type = 'relance' AND statut <> 'echouee' AND tel_key IN (?)`,
    [[...byPhone.keys()]]
  );
  const done      = new Set(rows.map(r => `${r.facture_id}|${r.etape}|${r.echeance}`));
  const contacted = new Set(rows.filter(r => Number(r.today) === 1).map(r => r.tel_key as string));

  const relances: RelanceProposee[] = [];
  for (const [key, list] of byPhone) {
    // One subject per message: late invoices first, else the ones due soon, else the next one.
    const late   = list.filter(c => c.jours! < 0);
    const soon   = list.filter(c => c.jours! <= 2);
    const next   = list.filter(c => c.jours === Math.min(...list.map(x => x.jours!)));
    const target = late.length ? late : soon.length ? soon : next;
    const kind: RelanceKind = late.length ? "retard" : "rappel";

    const montant    = target.reduce((sum, c) => sum + c.reste, 0);
    const bodyParams = [
      target[0].client_nom.trim(),
      fmtMontant(montant),
      joinList(target.map(c => fmtDate(c.date_echeance!))),
      joinList(target.map(c => c.reference)),
    ];
    const dejaRelance = contacted.has(key);
    relances.push({
      facture_id:   target[0].id,
      facture_ids:  target.map(c => c.id),
      client_nom:   target[0].client_nom.trim(),
      telephone:    target[0].client_tel!,
      montant, kind,
      message:      buildMessage(kind, bodyParams),
      body_params:  bodyParams,
      deja_relance: dejaRelance,
      a_faire:      !dejaRelance && target.some(c => {
        const etape = etapeFor(c.jours!);
        return etape !== null && !done.has(`${c.id}|${etape}|${c.date_echeance}`);
      }),
    });
  }
  return relances.sort((a, b) => b.montant - a.montant);
}

export async function getCreances(): Promise<CreancesData> {
  await ensureCreancesSchema();
  const creances = await listOpen();
  const relances = await buildRelances(creances);
  const sum = (list: Creance[]) => list.reduce((total, c) => total + c.reste, 0);
  return {
    creances, relances,
    totaux: {
      du:            sum(creances),
      en_retard:     sum(creances.filter(c => c.jours !== null && c.jours < 0)),
      aujourdhui:    sum(creances.filter(c => c.jours === 0)),
      sans_echeance: sum(creances.filter(c => c.jours === null)),
      clients:       new Set(creances.map(c => phoneKey(c.client_tel) || c.client_nom.trim().toUpperCase())).size,
    },
  };
}

/** Outstanding debt of a phone number, shown to the seller before granting new credit. */
export async function getDetteClient(telephone: string): Promise<{ montant: number; factures: number; jours_retard: number; depuis: string | null }> {
  await ensureCreancesSchema();
  const key  = phoneKey(telephone);
  const list = key ? (await listOpen()).filter(c => phoneKey(c.client_tel) === key) : [];
  return {
    montant:      list.reduce((sum, c) => sum + c.reste, 0),
    factures:     list.length,
    jours_retard: Math.max(0, ...list.map(c => -(c.jours ?? 0))),
    depuis:       list.map(c => c.date_vente).sort()[0] ?? null,
  };
}

export async function getHistorique(factureId: number): Promise<HistoriqueEntry[]> {
  await ensureCreancesSchema();
  const [events] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT type, canal, statut, montant, erreur, message, admin_nom, created_at,
            DATE_FORMAT(echeance, '%Y-%m-%d') AS echeance, DATE_FORMAT(nouvelle_echeance, '%Y-%m-%d') AS nouvelle
     FROM facture_relances WHERE facture_id = ?`, [factureId]
  );
  const [payments] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT fp.montant, fp.mode_paiement, fp.created_at, COALESCE(fp.admin_nom, au.nom, util.nom) AS auteur
     FROM facture_paiements fp
     LEFT JOIN admin_users au ON au.id = fp.admin_id
     LEFT JOIN utilisateurs util ON util.id = fp.admin_id
     WHERE fp.facture_id = ?`, [factureId]
  );
  const history: HistoriqueEntry[] = [
    ...events.map(e => ({
      type:    e.type as "relance" | "report",
      date:    new Date(e.created_at).toISOString(),
      auteur:  e.admin_nom as string | null,
      montant: e.montant === null ? null : Number(e.montant),
      statut:  e.statut as string | null,
      detail:  e.type === "report"
        ? `${e.echeance ? fmtDate(e.echeance) : "Sans échéance"} → ${fmtDate(e.nouvelle)}`
        : ((e.erreur ?? e.message) as string | null),
    })),
    ...payments.map(p => ({
      type:    "paiement" as const,
      date:    new Date(p.created_at).toISOString(),
      auteur:  p.auteur as string | null,
      montant: Number(p.montant),
      statut:  null,
      detail:  p.mode_paiement as string | null,
    })),
  ];
  return history.sort((a, b) => b.date.localeCompare(a.date));
}

// ─── Writes ───────────────────────────────────────────────────────────────────

type Actor = { id: number; nom: string; compte?: "admin" | "staff" };

async function lockOpenFacture(conn: mysql.PoolConnection, id: number): Promise<mysql.RowDataPacket> {
  // Lock the row first, so that the paid amount read next includes any concurrent payment.
  await conn.execute("SELECT id FROM factures WHERE id = ? FOR UPDATE", [id]);
  const [rows] = await conn.execute<mysql.RowDataPacket[]>(
    `SELECT f.id, f.reference, f.client_nom, f.total, f.statut_paiement, f.montant_acompte, f.mode_paiement, f.created_at,
            DATE_FORMAT(f.date_echeance, '%Y-%m-%d') AS date_echeance, ${PAYE_SQL} AS paye,
            (SELECT COUNT(*) FROM facture_paiements x WHERE x.facture_id = f.id) AS nb_paiements
     FROM factures f WHERE f.id = ? AND ${OPEN_WHERE_SQL} FOR UPDATE`, [id]
  );
  if (!rows[0]) throw new CreanceError("Cette facture est introuvable ou déjà soldée.", 404);
  return rows[0];
}

export async function inTransaction<T>(fn: (conn: mysql.PoolConnection) => Promise<T>): Promise<T> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * Older deposits may exist only on the invoice: keep them in the payment history,
 * otherwise the first recorded payment would replace them in the paid total.
 */
export async function keepOlderDeposit(conn: mysql.PoolConnection, f: mysql.RowDataPacket): Promise<void> {
  if (Number(f.nb_paiements) > 0 || Number(f.paye) <= 0) return;
  await conn.execute(
    "INSERT INTO facture_paiements (facture_id, montant, mode_paiement, created_at) VALUES (?,?,?,?)",
    [f.id, f.paye, f.mode_paiement, f.created_at]
  );
}

/**
 * Records a payment: history, invoice and cash register together, or nothing.
 * `resteAttendu` is the balance the seller had on screen; a mismatch means the
 * invoice changed meanwhile (double click, second seller) and nothing is saved.
 */
export async function encaisser(id: number, data: { montant: number; mode: string; resteAttendu: number }, actor: Actor): Promise<{ reste: number }> {
  await ensureCreancesSchema();
  const reste = await inTransaction(async conn => {
    const f     = await lockOpenFacture(conn, id);
    const paye  = Number(f.paye);
    const avant = Math.max(0, Number(f.total) - paye);
    if (Math.abs(avant - data.resteAttendu) > 0.01) {
      throw new CreanceError("Le solde de cette facture vient de changer. Vérifiez le nouveau montant.", 409);
    }
    if (data.montant > avant) throw new CreanceError(`Montant supérieur au reste à payer (${fmtMontant(avant)}).`);

    await keepOlderDeposit(conn, f);
    await conn.execute(
      "INSERT INTO facture_paiements (facture_id, montant, mode_paiement, admin_id, admin_nom) VALUES (?,?,?,?,?)",
      [id, data.montant, data.mode, actor.id, actor.nom]
    );
    const apres = avant - data.montant;
    if (apres <= 0) {
      await conn.execute(
        "UPDATE factures SET statut = 'paye', statut_paiement = 'paye_total', montant_acompte = NULL, mode_paiement = ? WHERE id = ?",
        [data.mode, id]
      );
    } else {
      await conn.execute(
        "UPDATE factures SET statut_paiement = 'acompte', montant_acompte = ?, mode_paiement = ? WHERE id = ?",
        [paye + data.montant, data.mode, id]
      );
    }
    await createFinanceEntry({
      type:          "vente",
      mode_paiement: data.mode,
      categorie:     "Vente boutique",
      description:   `Paiement ${f.reference} – ${f.client_nom}`,
      montant:       data.montant,
      date_entree:   new Date().toISOString().slice(0, 10),
      admin_id:      actor.id,
      admin_nom:     actor.nom,
      facture_id:    id,
      caisse_id:     caisseOf(actor),
    }, conn);
    return apres;
  });
  invalidateVentesStats();
  return { reste };
}

export async function reporterEcheance(id: number, echeance: string, actor: Actor): Promise<void> {
  await ensureCreancesSchema();
  await inTransaction(async conn => {
    const f = await lockOpenFacture(conn, id);
    if (f.date_echeance === echeance) return;
    await conn.execute("UPDATE factures SET date_echeance = ? WHERE id = ?", [echeance, id]);
    await conn.execute(
      "INSERT INTO facture_relances (facture_id, type, echeance, nouvelle_echeance, admin_nom) VALUES (?, 'report', ?, ?, ?)",
      [id, f.date_echeance, echeance, actor.nom]
    );
  });
}

type SendResult = { success: boolean; messageId?: string; error?: string };

/**
 * Sends one reminder to the client of an invoice, at most once a day per client.
 * `montantAttendu` ties the send to the message the seller approved on screen.
 * Without `send`, the seller sends the message from their own WhatsApp ("lien").
 */
export async function relancer(
  factureId: number, montantAttendu: number, actor: Actor,
  send: ((relance: RelanceProposee) => Promise<SendResult>) | null
): Promise<void> {
  await ensureCreancesSchema();
  const { creances, relances } = await getCreances();
  const relance = relances.find(r => r.facture_ids.includes(factureId));
  if (!relance) throw new CreanceError("Relance impossible : facture soldée, sans échéance ou numéro invalide.");
  if (Math.abs(relance.montant - montantAttendu) > 0.01) {
    throw new CreanceError("Le montant dû vient de changer. Relisez le message avant l'envoi.", 409);
  }

  const key     = phoneKey(relance.telephone);
  const targets = creances.filter(c => relance.facture_ids.includes(c.id));

  // Reserve the send under a per-client lock, before contacting WhatsApp.
  const ids = await withClientLock(key, async conn => {
    const [[sent]] = await conn.execute<mysql.RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM facture_relances
       WHERE type = 'relance' AND statut <> 'echouee' AND tel_key = ? AND DATE(created_at) = CURDATE()`, [key]
    );
    if (Number(sent.n) > 0) throw new CreanceError("Ce client a déjà été relancé aujourd'hui.", 409);
    const inserted: number[] = [];
    for (const c of targets) {
      const [result] = await conn.execute<mysql.ResultSetHeader>(
        `INSERT INTO facture_relances (facture_id, type, etape, echeance, canal, statut, tel_key, montant, message, admin_nom)
         VALUES (?, 'relance', ?, ?, ?, ?, ?, ?, ?, ?)`,
        [c.id, etapeFor(c.jours!), c.date_echeance, send ? "api" : "lien", send ? "en_cours" : "ouverte",
         key, c.reste, relance.message, actor.nom]
      );
      inserted.push(result.insertId);
    }
    return inserted;
  });
  if (!send) return;

  const result = await send(relance);
  await db.query(
    "UPDATE facture_relances SET statut = ?, wa_message_id = ?, erreur = ? WHERE id IN (?)",
    [result.success ? "envoyee" : "echouee", result.messageId ?? null, result.error?.slice(0, 500) ?? null, ids]
  );
  if (!result.success) throw new CreanceError(`WhatsApp a refusé l'envoi : ${result.error ?? "erreur inconnue"}`, 502);
}

async function withClientLock<T>(key: string, fn: (conn: mysql.PoolConnection) => Promise<T>): Promise<T> {
  const conn = await db.getConnection();
  const name = `relance:${key}`;
  try {
    const [[lock]] = await conn.execute<mysql.RowDataPacket[]>("SELECT GET_LOCK(?, 5) AS ok", [name]);
    if (Number(lock.ok) !== 1) throw new CreanceError("Une relance est déjà en cours pour ce client.", 409);
    try {
      return await fn(conn);
    } finally {
      await conn.execute("SELECT RELEASE_LOCK(?)", [name]);
    }
  } finally {
    conn.release();
  }
}

const WA_STATUTS: Record<string, { statut: string; depuis: string[] }> = {
  delivered: { statut: "distribuee", depuis: ["en_cours", "envoyee"] },
  read:      { statut: "lue",        depuis: ["en_cours", "envoyee", "distribuee"] },
  failed:    { statut: "echouee",    depuis: ["en_cours", "envoyee"] },
};

/** Applies a WhatsApp delivery receipt. Receipts can arrive out of order, so a status never goes back. */
export async function updateRelanceStatut(waMessageId: string, waStatus: string, erreur: string | null): Promise<boolean> {
  const next = WA_STATUTS[waStatus];
  if (!next || !waMessageId) return false;
  await ensureCreancesSchema();
  const [result] = await db.query<mysql.ResultSetHeader>(
    "UPDATE facture_relances SET statut = ?, erreur = COALESCE(?, erreur) WHERE wa_message_id = ? AND statut IN (?)",
    [next.statut, erreur?.slice(0, 500) ?? null, waMessageId, next.depuis]
  );
  return result.affectedRows > 0;
}
