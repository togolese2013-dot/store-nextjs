import type mysql from "mysql2/promise";
import { db } from "./db";
import { ajouterLigne, couper, preparerChaine } from "./journal-chaine";
import { CONNEXIONS, isDomaine, libelleAction, type Domaine, type LigneJournal } from "./journal-regles";
import type { Compte } from "./ventes";

// History of what is changed in the admin. Written by backend/lib/journal.ts, read here
// together with the sign-ins of security_logs. Lines are never erased (see journal-chaine.ts).

let schemaReady: Promise<void> | null = null;

export function ensureJournalSchema(): Promise<void> {
  schemaReady ??= db.execute(`
    CREATE TABLE IF NOT EXISTS journal_actions (
      id         BIGINT AUTO_INCREMENT PRIMARY KEY,
      created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
      compte     VARCHAR(10)  NOT NULL,
      auteur_id  INT          NOT NULL,
      auteur_nom VARCHAR(150) NOT NULL,
      domaine    VARCHAR(20)  NOT NULL,
      action     VARCHAR(120) NOT NULL,
      cible      VARCHAR(255) NULL,
      details    JSON         NULL,
      INDEX idx_ja_date (created_at),
      INDEX idx_ja_auteur (compte, auteur_id, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `).then(() => preparerChaine("journal_actions")).catch(err => { schemaReady = null; throw err; });
  return schemaReady;
}

/** Besides the accounts of the admin: the customers of the site, and the server itself (auteur_id 0) */
export type CompteJournal = Compte | "site" | "systeme";

export async function noterAction(ligne: {
  compte: CompteJournal; auteur_id: number; auteur_nom: string; domaine: Domaine; action: string; cible: string | null; details: string[];
}): Promise<void> {
  await ensureJournalSchema();
  await ajouterLigne("journal_actions", {
    compte: ligne.compte, auteur_id: ligne.auteur_id, auteur_nom: couper(ligne.auteur_nom, 150), domaine: ligne.domaine, action: couper(ligne.action, 120),
    cible: ligne.cible === null ? null : couper(ligne.cible, 255), details: ligne.details.length ? JSON.stringify(ligne.details.map(d => couper(d, 1000))) : null,
  });
}

export interface JournalFiltres {
  auteur:  { id: number; compte: Compte } | null;
  domaine: Domaine | null;
  du:      string | null; // YYYY-MM-DD
  au:      string | null;
  offset:  number;
  limit:   number;
}

/** Name typed at sign-in: the user name, or the address when the account has none. */
const PERSONNES_SQL = `
  SELECT 'admin' AS compte, id, nom, LOWER(username) AS username, LOWER(email) AS email, actif FROM admin_users
  UNION ALL
  SELECT 'staff', id, nom, LOWER(username), LOWER(email), actif FROM utilisateurs`;

export async function getJournal(f: JournalFiltres): Promise<{ items: LigneJournal[]; total: number }> {
  await ensureJournalSchema();
  const parts: string[] = [], params: (string | number)[] = [];
  const periode = (col: string) => {
    let sql = "";
    if (f.du) { sql += ` AND ${col} >= ?`; params.push(f.du); }
    if (f.au) { sql += ` AND ${col} < ? + INTERVAL 1 DAY`; params.push(f.au); }
    return sql;
  };

  if (f.domaine !== "connexions") {
    let where = `TRUE${periode("j.created_at")}`;
    if (f.domaine) { where += " AND j.domaine = ?"; params.push(f.domaine); }
    if (f.auteur)  { where += " AND j.auteur_id = ? AND j.compte = ?"; params.push(f.auteur.id, f.auteur.compte); }
    parts.push(`SELECT 'j' AS source, j.id, j.created_at, j.auteur_nom AS auteur, j.domaine, j.action, j.cible, CAST(j.details AS CHAR) AS details, NULL AS ip
                FROM journal_actions j WHERE ${where}`);
  }
  if (!f.domaine || f.domaine === "connexions") {
    let where = `TRUE${periode("s.created_at")}`;
    if (f.auteur) {
      where += ` AND EXISTS (SELECT 1 FROM (${PERSONNES_SQL}) p WHERE p.id = ? AND p.compte = ? AND LOWER(s.username) IN (p.username, p.email))`;
      params.push(f.auteur.id, f.auteur.compte);
    }
    parts.push(`SELECT 's' AS source, s.id, s.created_at, s.username AS auteur, 'connexions' AS domaine, s.action, NULL AS cible, NULL AS details, s.ip
                FROM security_logs s WHERE ${where}`);
  }
  const union = parts.join(" UNION ALL ");
  const [[rows], [[count]], [personnes]] = await Promise.all([
    db.query<mysql.RowDataPacket[]>(`SELECT * FROM (${union}) x ORDER BY x.created_at DESC, x.id DESC LIMIT ? OFFSET ?`, [...params, f.limit, f.offset]),
    db.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS total FROM (${union}) x`, params),
    db.query<mysql.RowDataPacket[]>(PERSONNES_SQL),
  ]);
  // A closed account may have had the same user name: the one in use comes first
  personnes.sort((a, b) => Number(b.actif) - Number(a.actif) || Number(b.id) - Number(a.id));
  const nomDe = (login: string) => personnes.find(p => [p.username, p.email].includes(login.toLowerCase()))?.nom ?? login;

  return {
    total: Number(count.total),
    items: rows.map((r): LigneJournal => ({
      id:      `${r.source}${r.id}`,
      date:    new Date(r.created_at).toISOString(),
      auteur:  r.source === "s" ? String(nomDe(String(r.auteur))) : String(r.auteur),
      domaine: isDomaine(r.domaine) ? r.domaine : "reglages",
      action:  r.source === "s" ? CONNEXIONS[r.action] ?? String(r.action) : libelleAction(String(r.action)),
      cible:   r.cible ?? null,
      details: r.details ? JSON.parse(r.details) : [],
      ip:      r.ip || null,
    })),
  };
}

export interface Personne { id: number; compte: Compte; nom: string }

/** Everyone with an account. The driver accounts of the delivery space only act, they have no schedule. */
export async function listPersonnes(livreurs = true): Promise<Personne[]> {
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT id, 'admin' AS compte, nom FROM admin_users WHERE actif = 1 ${livreurs ? "" : "AND role <> 'livreur'"}
     UNION ALL SELECT id, 'staff', nom FROM utilisateurs WHERE actif = 1`
  );
  return rows.map(r => ({ id: Number(r.id), compte: r.compte as Compte, nom: String(r.nom) })).sort((a, b) => a.nom.localeCompare(b.nom, "fr"));
}
