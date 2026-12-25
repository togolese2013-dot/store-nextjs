import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, randomInt } from "crypto";
import type mysql from "mysql2/promise";
import { CreanceError, inTransaction } from "./creances";
import { db } from "./db";
import type { Compte } from "./ventes";

// Second step of the sign-in: a six-digit code made by an application of the phone (RFC 6238),
// or one of the eight recovery codes. Server only.

const PAS_S = 30, CHIFFRES = 6, CODES = 8;
export const APPAREIL_JOURS = 30;
const EMETTEUR = "Togolese Shop";
/** No 0/O nor 1/I/L: these codes are copied by hand */
const LETTRES = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const BASE32  = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

interface Personne { compte: Compte; id: number }

let schemaReady: Promise<void> | null = null;
export function ensureDoubleAuthSchema(): Promise<void> {
  schemaReady ??= (async () => {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS double_auth (
        compte      VARCHAR(10)  NOT NULL,
        auteur_id   INT          NOT NULL,
        secret      VARCHAR(255) NOT NULL,
        active_le   DATETIME     NULL,
        dernier_pas BIGINT       NOT NULL DEFAULT 0,
        codes       TEXT         NOT NULL,
        PRIMARY KEY (compte, auteur_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS appareils_reconnus (
        jeton     CHAR(64)    PRIMARY KEY,
        compte    VARCHAR(10) NOT NULL,
        auteur_id INT         NOT NULL,
        expire_le DATETIME    NOT NULL,
        INDEX idx_ar_personne (compte, auteur_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  })().catch(err => { schemaReady = null; throw err; });
  return schemaReady;
}

// ─── Secret and codes ─────────────────────────────────────────────────────────

/** Another key than the one of the sessions, made from the same secret. */
export function cleDerivee(usage: string): Buffer {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is not set");
  return Buffer.from(hkdfSync("sha256", secret, "", usage, 32));
}

const lien = (p: Personne) => Buffer.from(`${p.compte}:${p.id}`); // a secret copied to another account does not open

function chiffrer(p: Personne, secret: Buffer): string {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", cleDerivee("double-auth"), iv).setAAD(lien(p));
  return Buffer.concat([iv, cipher.update(secret), cipher.final(), cipher.getAuthTag()]).toString("base64");
}

function dechiffrer(p: Personne, texte: string): Buffer | null {
  try {
    const data = Buffer.from(texte, "base64");
    const decipher = createDecipheriv("aes-256-gcm", cleDerivee("double-auth"), data.subarray(0, 12)).setAAD(lien(p)).setAuthTag(data.subarray(-16));
    return Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]);
  } catch {
    return null; // JWT_SECRET was changed: the recovery codes still work
  }
}

function base32(data: Buffer): string {
  const bits = [...data].map(b => b.toString(2).padStart(8, "0")).join("");
  return (bits.match(/.{1,5}/g) ?? []).map(b => BASE32[parseInt(b.padEnd(5, "0"), 2)]).join("");
}

export function codeDuPas(secret: Buffer, pas: number): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(pas));
  const hash = createHmac("sha1", secret).update(message).digest();
  const debut = hash[hash.length - 1] & 15;
  return String((hash.readUInt32BE(debut) & 0x7fffffff) % 10 ** CHIFFRES).padStart(CHIFFRES, "0");
}

/** Step of the code, or null. The phone may be half a minute early or late. */
function trouverPas(secret: Buffer, code: string): number | null {
  const pas = Math.floor(Date.now() / 1000 / PAS_S);
  return [pas, pas - 1, pas + 1].find(p => codeDuPas(secret, p) === code) ?? null;
}

const hacher = (p: Personne, code: string) => createHash("sha256").update(`${p.compte}:${p.id}:${code}`).digest("hex");
const nettoyer = (code: unknown) => typeof code === "string" ? code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 20) : "";

function nouveauxCodes(): string[] {
  return Array.from({ length: CODES }, () => Array.from({ length: 12 }, () => LETTRES[randomInt(LETTRES.length)]).join(""));
}
const lisible = (codes: string[]) => codes.map(c => c.match(/.{4}/g)!.join("-"));

async function lire(conn: mysql.Pool | mysql.PoolConnection, p: Personne, lock = false): Promise<mysql.RowDataPacket | undefined> {
  const [[row]] = await conn.execute<mysql.RowDataPacket[]>(`SELECT * FROM double_auth WHERE compte = ? AND auteur_id = ? ${lock ? "FOR UPDATE" : ""}`, [p.compte, p.id]);
  return row;
}

// ─── Own account ──────────────────────────────────────────────────────────────

export interface EtatDoubleAuth { active: boolean; codes: number }

export async function etatDoubleAuth(p: Personne): Promise<EtatDoubleAuth> {
  await ensureDoubleAuthSchema();
  const row = await lire(db, p);
  return { active: Boolean(row?.active_le), codes: row?.active_le ? JSON.parse(row.codes).length : 0 };
}

/** New secret to scan. Nothing is asked at the sign-in before the first code is checked. */
export async function preparer(p: Personne, nom: string): Promise<{ secret: string; adresse: string }> {
  await ensureDoubleAuthSchema();
  const secret = randomBytes(20);
  await inTransaction(async conn => {
    if ((await lire(conn, p, true))?.active_le) throw new CreanceError("La double authentification est déjà active.", 409);
    await conn.execute(
      "INSERT INTO double_auth (compte, auteur_id, secret, codes) VALUES (?,?,?,'[]') ON DUPLICATE KEY UPDATE secret = VALUES(secret), dernier_pas = 0",
      [p.compte, p.id, chiffrer(p, secret)]);
  });
  const texte = base32(secret);
  return { secret: texte, adresse: `otpauth://totp/${encodeURIComponent(`${EMETTEUR}:${nom}`)}?secret=${texte}&issuer=${encodeURIComponent(EMETTEUR)}` };
}

/** Checks a code once: the same one never works twice. */
async function consommer(conn: mysql.PoolConnection, p: Personne, row: mysql.RowDataPacket, saisie: unknown): Promise<"code" | "secours" | null> {
  const code = nettoyer(saisie);
  if (/^\d{6}$/.test(code)) {
    const secret = dechiffrer(p, row.secret);
    const pas = secret && trouverPas(secret, code);
    if (!pas || pas <= Number(row.dernier_pas)) return null;
    await conn.execute("UPDATE double_auth SET dernier_pas = ? WHERE compte = ? AND auteur_id = ?", [pas, p.compte, p.id]);
    return "code";
  }
  const codes: string[] = JSON.parse(row.codes);
  const hash = hacher(p, code);
  if (!codes.includes(hash)) return null;
  await conn.execute("UPDATE double_auth SET codes = ? WHERE compte = ? AND auteur_id = ?", [JSON.stringify(codes.filter(c => c !== hash)), p.compte, p.id]);
  return "secours";
}

/** Null when the code is wrong or already used. */
export async function verifierCode(p: Personne, code: unknown): Promise<"code" | "secours" | null> {
  await ensureDoubleAuthSchema();
  return inTransaction(async conn => {
    const row = await lire(conn, p, true);
    return row?.active_le ? consommer(conn, p, row, code) : null;
  });
}

/** Turns it on with a first code; also makes new recovery codes once it is on. Null when the code is wrong. */
export async function activer(p: Personne, code: unknown): Promise<string[] | null> {
  await ensureDoubleAuthSchema();
  return inTransaction(async conn => {
    const row = await lire(conn, p, true);
    if (!row) throw new CreanceError("Recommencez l'activation.", 409);
    if (await consommer(conn, p, row, code) !== "code") return null;
    const codes = nouveauxCodes();
    await conn.execute("UPDATE double_auth SET active_le = COALESCE(active_le, NOW()), codes = ? WHERE compte = ? AND auteur_id = ?",
      [JSON.stringify(codes.map(c => hacher(p, c))), p.compte, p.id]);
    return lisible(codes);
  });
}

export async function retirerDoubleAuth(p: Personne): Promise<boolean> {
  await ensureDoubleAuthSchema();
  const [result] = await db.execute<mysql.ResultSetHeader>("DELETE FROM double_auth WHERE compte = ? AND auteur_id = ?", [p.compte, p.id]);
  await oublierAppareils(p);
  return result.affectedRows > 0;
}

/** "admin_3" for each account that has it. */
export async function listeDoubleAuth(): Promise<string[]> {
  await ensureDoubleAuthSchema();
  const [rows] = await db.query<mysql.RowDataPacket[]>("SELECT compte, auteur_id FROM double_auth WHERE active_le IS NOT NULL");
  return rows.map(r => `${r.compte}_${r.auteur_id}`);
}

// ─── Known devices ────────────────────────────────────────────────────────────

const hacherJeton = (jeton: string) => createHash("sha256").update(jeton).digest("hex");

/** Returns the value to keep in the cookie of the device. */
export async function reconnaitreAppareil(p: Personne): Promise<string> {
  const jeton = randomBytes(32).toString("base64url");
  await db.execute("DELETE FROM appareils_reconnus WHERE expire_le < NOW()");
  await db.execute(`INSERT INTO appareils_reconnus (jeton, compte, auteur_id, expire_le) VALUES (?,?,?, NOW() + INTERVAL ${APPAREIL_JOURS} DAY)`, [hacherJeton(jeton), p.compte, p.id]);
  return jeton;
}

export async function appareilReconnu(p: Personne, jeton: unknown): Promise<boolean> {
  if (typeof jeton !== "string" || !jeton) return false;
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    "SELECT 1 FROM appareils_reconnus WHERE jeton = ? AND compte = ? AND auteur_id = ? AND expire_le > NOW()", [hacherJeton(jeton), p.compte, p.id]);
  return rows.length > 0;
}

export async function oublierAppareils(p: Personne): Promise<void> {
  await ensureDoubleAuthSchema();
  await db.execute("DELETE FROM appareils_reconnus WHERE compte = ? AND auteur_id = ?", [p.compte, p.id]);
}
