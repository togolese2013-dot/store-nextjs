import type mysql from "mysql2/promise";
import { db } from "./db";
import { findBoutiqueClientIdByPhone } from "./admin-db";
import { DEBUT_POINTS, ensureSuiviSchema, VENTES_CLIENTS_SQL, type Executor } from "./clients-suivi";
import { refusPoints, valeurPoints } from "./clients-regles";
import { CreanceError, inTransaction } from "./creances";

// Loyalty points. Points earned and used are read from the sales; only the corrections made
// by an administrator are saved apart.

let schemaReady: Promise<void> | null = null;

export function ensureFideliteSchema(): Promise<void> {
  schemaReady ??= createSchema().catch(err => { schemaReady = null; throw err; });
  return schemaReady;
}

async function createSchema(): Promise<void> {
  await ensureSuiviSchema();
  await db.execute(`
    CREATE TABLE IF NOT EXISTS fidelite_ajustements (
      id         INT AUTO_INCREMENT PRIMARY KEY,
      client_id  INT          NOT NULL,
      points     INT          NOT NULL,
      motif      VARCHAR(255) NOT NULL,
      admin_nom  VARCHAR(150) NOT NULL,
      created_at TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_fa_client (client_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // First start of the programme. IGNORE: the day never moves afterwards.
  await db.execute("INSERT IGNORE INTO settings (`key`, `value`) VALUES (?, DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s'))", [DEBUT_POINTS]);
}

export interface SoldePoints { gagnes: number; utilises: number; solde: number }

/** Points of every client who has some, or of a single one. `gagnes` includes the corrections. */
async function getSoldes(executor: Executor, clientId?: number): Promise<Map<number, SoldePoints>> {
  const filter = clientId ? "WHERE client_id = ?" : "", params = clientId ? [clientId] : [];
  const [rows] = await executor.query<mysql.RowDataPacket[]>(
    `SELECT client_id, SUM(gagnes) AS gagnes, SUM(utilises) AS utilises FROM (
       SELECT v.client_id, v.points_gagnes AS gagnes, v.points_utilises AS utilises FROM (${VENTES_CLIENTS_SQL}) v
       UNION ALL
       SELECT client_id, points, 0 FROM fidelite_ajustements
     ) p ${filter} GROUP BY client_id HAVING gagnes <> 0 OR utilises <> 0`, params
  );
  return new Map(rows.map(r => {
    const gagnes = Number(r.gagnes), utilises = Number(r.utilises);
    return [Number(r.client_id), { gagnes, utilises, solde: gagnes - utilises }];
  }));
}

const VIDE: SoldePoints = { gagnes: 0, utilises: 0, solde: 0 };

export async function getSoldeClient(clientId: number): Promise<SoldePoints> {
  await ensureFideliteSchema();
  return (await getSoldes(db, clientId)).get(clientId) ?? VIDE;
}

export async function getSoldesPoints(): Promise<Map<number, SoldePoints>> {
  await ensureFideliteSchema();
  return getSoldes(db);
}

/** Points shown to the seller. Zero for a number without a client. */
export async function getSoldeParTelephone(telephone: string): Promise<number> {
  const id = await findBoutiqueClientIdByPhone(telephone);
  return id ? (await getSoldeClient(id)).solde : 0;
}

export interface ClientPoints extends SoldePoints { id: number; nom: string; telephone: string | null }

export async function listClientsPoints(): Promise<ClientPoints[]> {
  const soldes = await getSoldesPoints();
  if (soldes.size === 0) return [];
  const [clients] = await db.query<mysql.RowDataPacket[]>("SELECT id, nom, telephone FROM boutique_clients WHERE id IN (?)", [[...soldes.keys()]]);
  return clients
    .map(c => ({ id: Number(c.id), nom: String(c.nom), telephone: c.telephone as string | null, ...soldes.get(Number(c.id))! }))
    .sort((a, b) => b.solde - a.solde || a.nom.localeCompare(b.nom));
}

export interface MouvementPoints { cle: string; titre: string; detail: string; date: string; points: number }

export async function getHistoriquePoints(clientId: number): Promise<MouvementPoints[]> {
  await ensureFideliteSchema();
  const [[ventes], [ajustements]] = await Promise.all([
    db.query<mysql.RowDataPacket[]>(
      `SELECT v.id, v.reference, v.net, v.points_gagnes, v.points_utilises, DATE_FORMAT(v.created_at, '%Y-%m-%d %H:%i:%s') AS date
       FROM (${VENTES_CLIENTS_SQL}) v WHERE v.client_id = ? AND (v.points_gagnes > 0 OR v.points_utilises > 0)`, [clientId]),
    db.query<mysql.RowDataPacket[]>(
      "SELECT id, points, motif, admin_nom, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS date FROM fidelite_ajustements WHERE client_id = ?", [clientId]),
  ]);
  const francs = (n: number) => `${n.toLocaleString("fr-FR")} F`;
  const lignes = ventes.flatMap((v): MouvementPoints[] => [
    ...(Number(v.points_gagnes) > 0 ? [{
      cle: `g${v.id}`, titre: `Achat ${v.reference}`, detail: `${francs(Number(v.net))} payés`, date: v.date, points: Number(v.points_gagnes),
    }] : []),
    ...(Number(v.points_utilises) > 0 ? [{
      cle: `u${v.id}`, titre: "Points utilisés", detail: `${francs(valeurPoints(Number(v.points_utilises)))} de réduction`, date: v.date, points: -Number(v.points_utilises),
    }] : []),
  ]);
  return [
    ...lignes,
    ...ajustements.map(a => ({ cle: `a${a.id}`, titre: "Ajustement", detail: `${a.motif}, par ${a.admin_nom}`, date: a.date as string, points: Number(a.points) })),
  ].sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Locks the client, then reads the balance. Must be the first read of the transaction: MySQL
 * would otherwise show the balance from before a sale that is being saved at the same time.
 */
export async function lockSolde(conn: mysql.PoolConnection, clientId: number): Promise<number> {
  const [[client]] = await conn.execute<mysql.RowDataPacket[]>("SELECT id FROM boutique_clients WHERE id = ? FOR UPDATE", [clientId]);
  if (!client) throw new CreanceError("Client introuvable.", 404);
  return (await getSoldes(conn, clientId)).get(clientId)?.solde ?? 0;
}

/** Client whose points a sale uses. To call before the transaction of the sale. */
export async function trouverClientPoints(telephone: string | null): Promise<number> {
  await ensureFideliteSchema();
  const id = telephone ? await findBoutiqueClientIdByPhone(telephone) : null;
  if (!id) throw new CreanceError("Ce client n'a pas encore de points.", 409);
  return id;
}

/** Discount given by the points of a sale. */
export function utiliserPoints(points: number, solde: number, montant: number): number {
  const refus = refusPoints(points, solde, montant);
  if (refus) throw new CreanceError(refus, 409);
  return valeurPoints(points);
}

export async function ajusterPoints(clientId: number, points: number, motif: string, admin: string): Promise<void> {
  await ensureFideliteSchema();
  await inTransaction(async conn => {
    const solde = await lockSolde(conn, clientId);
    if (solde + points < 0) throw new CreanceError("Ce client n'a pas assez de points.", 409);
    await conn.execute("INSERT INTO fidelite_ajustements (client_id, points, motif, admin_nom) VALUES (?, ?, ?, ?)", [clientId, points, motif, admin]);
  });
}
