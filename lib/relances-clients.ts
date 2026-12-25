import type mysql from "mysql2/promise";
import { db } from "./db";
import { phoneKey } from "./admin-db";
import { JOURS_INACTIF, joursAvantAnniversaire } from "./clients-regles";
import { getAchats } from "./clients-suivi";
import { CreanceError, inTransaction } from "./creances";
import { getSoldesPoints } from "./fidelite";

// Birthdays and clients who stopped buying. Nothing is sent from here: the team sends the
// message from WhatsApp, then says so, and the client leaves the list for a while.

export type TypeRelance = "anniversaire" | "inactif";

/** Days during which a client already contacted is not proposed again. */
const PAUSE = 30;
const JOURS_ANNIVERSAIRE = 7;

export interface ClientARelancer {
  id:           number;
  nom:          string;
  telephone:    string;
  achats:       number;
  total:        number;
  points:       number;
  dernier:      string | null;
  jours:        number | null; // since the last purchase
  anniversaire: string | null; // MM-DD
  dans:         number | null; // days before the birthday
}

export interface RelanceFaite { id: number; client_id: number; nom: string; type: TypeRelance; date: string; par: string }
export interface RelancesClients { anniversaires: ClientARelancer[]; inactifs: ClientARelancer[]; faites: RelanceFaite[] }

let schemaReady: Promise<void> | null = null;

export function ensureRelancesSchema(): Promise<void> {
  schemaReady ??= db.execute(`
    CREATE TABLE IF NOT EXISTS client_relances (
      id         INT AUTO_INCREMENT PRIMARY KEY,
      client_id  INT          NOT NULL,
      type       ENUM('anniversaire','inactif') NOT NULL,
      admin_nom  VARCHAR(150) NOT NULL,
      created_at TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_cr_client (client_id, type, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `).then(() => undefined).catch(err => { schemaReady = null; throw err; });
  return schemaReady;
}

export async function getRelancesClients(): Promise<RelancesClients> {
  await ensureRelancesSchema();
  const [achats, points] = await Promise.all([getAchats(), getSoldesPoints()]);
  const [[clients], [faites]] = await Promise.all([
    db.query<mysql.RowDataPacket[]>("SELECT id, nom, telephone, anniversaire FROM boutique_clients"),
    db.query<mysql.RowDataPacket[]>(
      `SELECT r.id, r.client_id, r.type, r.admin_nom, bc.nom, DATE_FORMAT(r.created_at, '%Y-%m-%d') AS date
       FROM client_relances r JOIN boutique_clients bc ON bc.id = r.client_id
       WHERE r.created_at >= NOW() - INTERVAL ${PAUSE} DAY ORDER BY r.id DESC`),
  ]);
  const enPause = new Set(faites.map(r => `${r.type}${r.client_id}`));

  const anniversaires: ClientARelancer[] = [], inactifs: ClientARelancer[] = [];
  for (const c of clients) {
    if (phoneKey(c.telephone).length < 8) continue; // cannot be written to
    const id = Number(c.id), a = achats.get(id);
    const client: ClientARelancer = {
      id, nom: String(c.nom), telephone: String(c.telephone), achats: a?.achats ?? 0, total: a?.total ?? 0,
      points: points.get(id)?.solde ?? 0, dernier: a?.dernier ?? null, jours: a?.jours ?? null,
      anniversaire: c.anniversaire ?? null, dans: c.anniversaire ? joursAvantAnniversaire(c.anniversaire) : null,
    };
    if (client.dans !== null && client.dans <= JOURS_ANNIVERSAIRE && !enPause.has(`anniversaire${id}`)) anniversaires.push(client);
    if (client.jours !== null && client.jours > JOURS_INACTIF && !enPause.has(`inactif${id}`)) inactifs.push(client);
  }
  return {
    anniversaires: anniversaires.sort((a, b) => a.dans! - b.dans! || a.nom.localeCompare(b.nom)),
    inactifs:      inactifs.sort((a, b) => b.total - a.total),
    faites:        faites.map(r => ({ id: Number(r.id), client_id: Number(r.client_id), nom: String(r.nom), type: r.type, date: r.date, par: String(r.admin_nom) })),
  };
}

export async function noterRelance(clientId: number, type: TypeRelance, admin: string): Promise<void> {
  await ensureRelancesSchema();
  await inTransaction(async conn => {
    // Locked first: two people may confirm the same message, it is saved once
    const [[client]] = await conn.execute<mysql.RowDataPacket[]>("SELECT id FROM boutique_clients WHERE id = ? FOR UPDATE", [clientId]);
    if (!client) throw new CreanceError("Client introuvable.", 404);
    const [[saved]] = await conn.execute<mysql.RowDataPacket[]>(
      `SELECT id FROM client_relances WHERE client_id = ? AND type = ? AND created_at >= NOW() - INTERVAL ${PAUSE} DAY LIMIT 1`, [clientId, type]);
    if (!saved) await conn.execute("INSERT INTO client_relances (client_id, type, admin_nom) VALUES (?, ?, ?)", [clientId, type, admin]);
  });
}
