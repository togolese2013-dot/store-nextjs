import { db } from "@/lib/db";
import { ajouterLigne, couper, preparerChaine } from "@/lib/journal-chaine";
import type mysql from "mysql2/promise";

let schemaReady: Promise<void> | null = null;
export function ensureSecurityLogsTable(): Promise<void> {
  schemaReady ??= db.execute(`
    CREATE TABLE IF NOT EXISTS security_logs (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      action      VARCHAR(50)  NOT NULL,
      username    VARCHAR(100) NOT NULL,
      ip          VARCHAR(45)  NOT NULL DEFAULT '',
      user_agent  VARCHAR(255) NULL,
      details     TEXT         NULL,
      created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_username (username),
      INDEX idx_action   (action),
      INDEX idx_created  (created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `).then(() => preparerChaine("security_logs")).catch(err => { schemaReady = null; throw err; });
  return schemaReady;
}

export type SecurityAction =
  | "login_success"
  | "login_failure"
  | "login_locked"
  | "logout"
  | "password_change"
  | "code_failure"
  | "code_recovery"
  | "double_auth_on"
  | "double_auth_codes"
  | "double_auth_off"
  | "double_auth_reset";

export async function logSecurityEvent(
  action:     SecurityAction,
  username:   string,
  ip:         string,
  userAgent?: string,
  details?:   string,
) {
  try {
    await ensureSecurityLogsTable();
    await ajouterLigne("security_logs", {
      action, username: couper(username, 100), ip: couper(ip, 45), user_agent: userAgent ? couper(userAgent, 255) : null, details: details ?? null,
    });
  } catch (err) {
    console.error("[security-log]", action, err); // never lets logging crash the app
  }
}

export async function getSecurityLogs(limit = 100): Promise<mysql.RowDataPacket[]> {
  const [rows] = await db.execute<mysql.RowDataPacket[]>(
    `SELECT id, action, username, ip, details, created_at
     FROM security_logs
     ORDER BY created_at DESC
     LIMIT ${Number(limit)}`
  );
  return rows as mysql.RowDataPacket[];
}
