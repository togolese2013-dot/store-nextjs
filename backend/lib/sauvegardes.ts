import { createHash } from "crypto";
import { once } from "events";
import { createReadStream, createWriteStream, existsSync } from "fs";
import { appendFile, chmod, copyFile, mkdir, readdir, rename, rm, stat } from "fs/promises";
import { resolve, join } from "path";
import { finished, pipeline } from "stream/promises";
import { createGunzip, createGzip } from "zlib";
import mysql from "mysql2/promise";

// Copies of the whole database. Written by this one path, so that what is tested is what runs at
// night. Each copy is read again before it is kept. scripts/copier-sauvegardes.sh takes them
// out of the server.

/** Must outlive the container: in production the working folder is mounted from the server. */
export const DOSSIER = resolve(process.env.BACKUP_DIR || join(process.cwd(), "backups"));
const ANCIEN_DOSSIER = "/tmp/togolese-backups";
/** Written by the outside copy once it has everything */
const TEMOIN_COPIE = join(DOSSIER, ".derniere-copie");

export const HEURE = 2; // UTC, which is also the time in Togo
const GARDER       = { auto: 30, manuelle: 10 };
const FIN          = "-- Fin de la sauvegarde";
const PAR_LOT      = 500;

export interface Sauvegarde { filename: string; size: number; createdAt: string; auto: boolean }

const NOM = /^backup_(\d{4}-\d{2}-\d{2})T[\d-]+(_manuelle)?\.sql\.gz$/;
export const nomValide = (name: string) => NOM.test(name);

function config(): mysql.ConnectionOptions {
  const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
  if (DB_HOST && DB_USER && DB_NAME) {
    return { host: DB_HOST, port: Number(DB_PORT) || 3306, user: DB_USER, password: DB_PASSWORD ?? "", database: DB_NAME };
  }
  const raw = process.env.DATABASE_URL || process.env.MYSQL_URL || process.env.MYSQL_PUBLIC_URL;
  if (!raw) throw new Error("Base de données non configurée.");
  const url = new URL(raw);
  return {
    host: url.hostname, port: Number(url.port) || 3306, user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), database: url.pathname.slice(1),
  };
}

async function preparerDossier(): Promise<void> {
  await mkdir(DOSSIER, { recursive: true, mode: 0o700 });
  await chmod(DOSSIER, 0o700); // the copies hold customers and password hashes
}

export async function lister(): Promise<Sauvegarde[]> {
  if (!existsSync(DOSSIER)) return [];
  const names = (await readdir(DOSSIER)).filter(nomValide);
  const files = await Promise.all(names.map(async filename => {
    const { size, mtime } = await stat(join(DOSSIER, filename));
    return { filename, size, createdAt: mtime.toISOString(), auto: !filename.includes("_manuelle") };
  }));
  return files.sort((a, b) => b.filename.localeCompare(a.filename));
}

export async function derniereCopieExterne(): Promise<string | null> {
  try { return (await stat(TEMOIN_COPIE)).mtime.toISOString(); } catch { return null; }
}

/** Every value as SQL text. Texts and JSON arrive as strings, see `typeCast`. */
function valeur(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (Buffer.isBuffer(v)) return v.length ? `0x${v.toString("hex")}` : "''";
  if (typeof v === "number" || typeof v === "bigint") return String(v);
  if (typeof v === "string") return mysql.escape(v);
  // Never guess: a wrong copy is worse than a failed one
  throw new Error(`Valeur de type ${typeof v} non prévue dans la sauvegarde.`);
}

async function ecrire(path: string): Promise<{ tables: number; lignes: number }> {
  const conn = await mysql.createConnection({
    ...config(), charset: "utf8mb4", dateStrings: true, supportBigNumbers: true, bigNumberStrings: true,
    // mysql2 turns JSON columns into objects: the copy needs their exact text
    typeCast: (field, next) => (field.type === "JSON" ? field.string("utf8") : next()),
  });
  const gzip = createGzip();
  const file = createWriteStream(path, { mode: 0o600 });
  const done = pipeline(gzip, file);
  done.catch(() => {}); // reported by the awaits below
  const add = async (text: string) => { if (!gzip.write(text)) await Promise.race([once(gzip, "drain"), done]); };
  let tables = 0, lignes = 0;
  try {
    await conn.query("SET SESSION time_zone = '+00:00'");
    // All the tables as they were at the same instant, while the shop goes on selling
    await conn.query("SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await conn.query("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
    await add(`-- Togolese Shop, ${new Date().toISOString()}\nSET NAMES utf8mb4;\nSET TIME_ZONE='+00:00';\nSET FOREIGN_KEY_CHECKS=0;\nSET UNIQUE_CHECKS=0;\nSET SQL_MODE='NO_AUTO_VALUE_ON_ZERO';\n\n`);

    const [list] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT TABLE_NAME AS nom FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME");
    for (const { nom } of list) {
      const table = mysql.escapeId(nom);
      const [[created]] = await conn.query<mysql.RowDataPacket[]>(`SHOW CREATE TABLE ${table}`);
      await add(`DROP TABLE IF EXISTS ${table};\n${created["Create Table"]};\n`);
      const [columns] = await conn.query<mysql.RowDataPacket[]>(
        "SELECT COLUMN_NAME AS nom, COLUMN_KEY AS cle, GENERATION_EXPRESSION AS calcul FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION", [nom]);
      const names = columns.filter(c => !c.calcul).map(c => mysql.escapeId(c.nom)).join(", ");
      const key   = columns.filter(c => c.cle === "PRI").map(c => mysql.escapeId(c.nom)).join(", ");
      for (let offset = 0; ; offset += PAR_LOT) {
        const [rows] = await conn.query<mysql.RowDataPacket[][]>({
          sql: `SELECT ${names} FROM ${table} ${key ? `ORDER BY ${key}` : ""} LIMIT ${PAR_LOT} OFFSET ${offset}`, rowsAsArray: true,
        });
        if (rows.length > 0) await add(rows.map(r => `INSERT INTO ${table} (${names}) VALUES (${r.map(valeur).join(", ")});\n`).join(""));
        lignes += rows.length;
        if (rows.length < PAR_LOT) break;
      }
      await add("\n");
      tables++;
    }
    const [triggers] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT TRIGGER_NAME AS nom, ACTION_TIMING AS moment, EVENT_MANIPULATION AS evenement, EVENT_OBJECT_TABLE AS cible, ACTION_STATEMENT AS corps FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE() ORDER BY TRIGGER_NAME");
    for (const t of triggers) {
      await add(`DELIMITER ;;\nCREATE TRIGGER ${mysql.escapeId(t.nom)} ${t.moment} ${t.evenement} ON ${mysql.escapeId(t.cible)} FOR EACH ROW ${t.corps};;\nDELIMITER ;\n`);
    }
    await add(`\nSET UNIQUE_CHECKS=1;\nSET FOREIGN_KEY_CHECKS=1;\n${FIN} : ${tables} tables, ${lignes} lignes\n`);
    gzip.end();
    await done;
    return { tables, lignes };
  } catch (err) {
    gzip.destroy();
    await finished(file).catch(() => {});
    throw err;
  } finally {
    await conn.end().catch(() => {});
  }
}

/** Reads the file again to its last line. Returns its fingerprint. */
async function relire(path: string, attendu: { tables: number; lignes: number }): Promise<string> {
  const hash = createHash("sha256");
  const raw  = createReadStream(path);
  raw.on("data", chunk => hash.update(chunk));
  let end = Buffer.alloc(0);
  await pipeline(raw, createGunzip(), async function (source) {
    for await (const chunk of source as AsyncIterable<Buffer>) end = Buffer.concat([end, chunk]).subarray(-200);
  });
  if (!end.toString("utf8").endsWith(`${FIN} : ${attendu.tables} tables, ${attendu.lignes} lignes\n`)) throw new Error("La sauvegarde relue est incomplète.");
  if (attendu.tables === 0) throw new Error("La sauvegarde ne contient aucune table.");
  return hash.digest("hex");
}

let enCours: Promise<Sauvegarde> | null = null;

/** Two requests at the same time share the same copy. */
export function sauvegarder(auto: boolean): Promise<Sauvegarde> {
  enCours ??= creer(auto).finally(() => { enCours = null; });
  return enCours;
}

async function creer(auto: boolean): Promise<Sauvegarde> {
  await preparerDossier();
  const filename = `backup_${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}${auto ? "" : "_manuelle"}.sql.gz`;
  const path = join(DOSSIER, filename), partial = `${path}.partiel`;
  try {
    const contenu = await ecrire(partial);
    const hash    = await relire(partial, contenu);
    await rename(partial, path);
    await appendFile(join(DOSSIER, "SHA256SUMS"), `${hash}  ${filename}\n`, { mode: 0o600 });
  } catch (err) {
    await rm(partial, { force: true });
    throw err;
  }
  // Only once the new one is safe
  const all = await lister();
  const old = [...all.filter(f => f.auto).slice(GARDER.auto), ...all.filter(f => !f.auto).slice(GARDER.manuelle)];
  await Promise.all(old.map(f => rm(join(DOSSIER, f.filename), { force: true })));
  const { size, mtime } = await stat(path);
  return { filename, size, createdAt: mtime.toISOString(), auto };
}

/** The night copy still to make: also true in the morning when the server was off at 2 o'clock. */
export function nuitManquante(files: Pick<Sauvegarde, "filename" | "auto">[], now: Date): boolean {
  const today = now.toISOString().slice(0, 10);
  return now.getUTCHours() >= HEURE && !files.some(f => f.auto && f.filename.startsWith(`backup_${today}T`));
}

/** Brings along the copies of the former temporary folder. */
export async function reprendreAnciennes(): Promise<void> {
  if (DOSSIER === ANCIEN_DOSSIER || !existsSync(ANCIEN_DOSSIER)) return;
  await preparerDossier();
  for (const name of (await readdir(ANCIEN_DOSSIER)).filter(nomValide)) {
    // Renamed: their sale items are damaged, they must not be taken for a good copy
    const target = join(DOSSIER, `ancienne-incomplete_${name}`);
    if (!existsSync(target)) { await copyFile(join(ANCIEN_DOSSIER, name), target); await chmod(target, 0o600); }
  }
}
