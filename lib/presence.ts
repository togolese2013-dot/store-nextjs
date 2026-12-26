import type mysql from "mysql2/promise";
import { CreanceError } from "./creances";
import { db } from "./db";
import { listPersonnes, type Personne } from "./journal";
import type { Horaire, Presence, Semaine } from "./presence-regles";
import type { Planning } from "./semaine-caisse";
import type { Compte } from "./ventes";

// Arrivals and departures, noted by each person from their own account.

let schemaReady: Promise<void> | null = null;

export function ensurePresenceSchema(): Promise<void> {
  schemaReady ??= createSchema().catch(err => { schemaReady = null; throw err; });
  return schemaReady;
}

async function createSchema(): Promise<void> {
  await db.execute(`
    CREATE TABLE IF NOT EXISTS presences (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      compte      VARCHAR(10)  NOT NULL,
      personne_id INT          NOT NULL,
      jour        DATE         NOT NULL,
      arrivee     TIME         NULL,
      depart      TIME         NULL,
      conge       TINYINT(1)   NOT NULL DEFAULT 0,
      corrige_par VARCHAR(150) NULL,
      motif       VARCHAR(255) NULL,
      UNIQUE KEY uq_presence (compte, personne_id, jour),
      INDEX idx_presence_jour (jour)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS presence_horaires (
      compte      VARCHAR(10) NOT NULL,
      personne_id INT         NOT NULL,
      depuis      DATE        NOT NULL,
      semaine     JSON        NOT NULL,
      PRIMARY KEY (compte, personne_id, depuis)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
}

export interface Qui { id: number; compte: Compte }
export interface PresencePersonne extends Personne { horaires: Horaire[]; presences: Presence[] }

const PRESENCE_SQL = `SELECT compte, personne_id, DATE_FORMAT(jour, '%Y-%m-%d') AS jour, TIME_FORMAT(arrivee, '%H:%i') AS arrivee,
  TIME_FORMAT(depart, '%H:%i') AS depart, conge, corrige_par, motif FROM presences`;
const toPresence = (r: mysql.RowDataPacket): Presence => ({
  jour: String(r.jour), arrivee: r.arrivee ?? null, depart: r.depart ?? null, conge: Number(r.conge) === 1, corrige_par: r.corrige_par ?? null, motif: r.motif ?? null,
});

const maintenant = () => { const iso = new Date().toISOString(); return { jour: iso.slice(0, 10), heure: iso.slice(11, 16) }; };

export async function getPresences(mois: string, only?: Qui): Promise<{ personnes: PresencePersonne[]; aujourdhui: string }> {
  await ensurePresenceSchema();
  const [personnes, [presences], [horaires]] = await Promise.all([
    listPersonnes(false),
    db.query<mysql.RowDataPacket[]>(`${PRESENCE_SQL} WHERE jour >= ? AND jour < ? + INTERVAL 1 MONTH ORDER BY jour`, [`${mois}-01`, `${mois}-01`]),
    db.query<mysql.RowDataPacket[]>("SELECT compte, personne_id, DATE_FORMAT(depuis, '%Y-%m-%d') AS depuis, semaine FROM presence_horaires ORDER BY depuis"),
  ]);
  const de = (p: Personne) => (r: mysql.RowDataPacket) => Number(r.personne_id) === p.id && r.compte === p.compte;
  return {
    aujourdhui: maintenant().jour,
    personnes: personnes.filter(p => !only || (p.id === only.id && p.compte === only.compte)).map(p => ({
      ...p, presences: presences.filter(de(p)).map(toPresence),
      horaires: horaires.filter(de(p)).map(h => ({ depuis: String(h.depuis), semaine: (typeof h.semaine === "string" ? JSON.parse(h.semaine) : h.semaine) as Semaine })),
    })),
  };
}

/** Schedules of the team, with the days off between two dates. Someone without either is left out. */
export async function lirePlannings(du: string, au: string): Promise<Map<number, Planning>> {
  await ensurePresenceSchema();
  const [[horaires], [conges]] = await Promise.all([
    db.query<mysql.RowDataPacket[]>("SELECT personne_id, DATE_FORMAT(depuis, '%Y-%m-%d') AS depuis, semaine FROM presence_horaires WHERE compte = 'staff'"),
    db.query<mysql.RowDataPacket[]>("SELECT personne_id, DATE_FORMAT(jour, '%Y-%m-%d') AS jour FROM presences WHERE compte = 'staff' AND conge = 1 AND jour BETWEEN ? AND ?", [du, au]),
  ]);
  const plannings = new Map<number, Planning>();
  const de = (r: mysql.RowDataPacket) => {
    const id = Number(r.personne_id), planning = plannings.get(id) ?? { horaires: [], conges: [] };
    plannings.set(id, planning);
    return planning;
  };
  for (const h of horaires) de(h).horaires.push({ depuis: String(h.depuis), semaine: typeof h.semaine === "string" ? JSON.parse(h.semaine) : h.semaine });
  for (const c of conges) de(c).conges.push(String(c.jour));
  return plannings;
}

async function lireJour(qui: Qui, jour: string): Promise<Presence | null> {
  const [[row]] = await db.query<mysql.RowDataPacket[]>(`${PRESENCE_SQL} WHERE compte = ? AND personne_id = ? AND jour = ?`, [qui.compte, qui.id, jour]);
  return row ? toPresence(row) : null;
}

/** The time is the server's, never the one of the device. */
export async function pointerArrivee(qui: Qui): Promise<string> {
  await ensurePresenceSchema();
  const { jour, heure } = maintenant();
  await db.execute(
    `INSERT INTO presences (compte, personne_id, jour, arrivee) VALUES (?,?,?,?)
     ON DUPLICATE KEY UPDATE conge = IF(arrivee IS NULL, 0, conge), arrivee = COALESCE(arrivee, VALUES(arrivee))`, [qui.compte, qui.id, jour, heure]
  );
  const saved = await lireJour(qui, jour);
  if (saved?.arrivee !== heure) throw new CreanceError(`Votre arrivée est déjà notée à ${saved?.arrivee}.`, 409);
  return heure;
}

/** Can be noted again later the same day, for someone who came back: the last one counts. */
export async function pointerDepart(qui: Qui): Promise<string> {
  await ensurePresenceSchema();
  const { jour, heure } = maintenant();
  const presence = await lireJour(qui, jour);
  if (!presence?.arrivee) throw new CreanceError("Notez d'abord votre arrivée.", 409);
  await db.execute("UPDATE presences SET depart = ? WHERE compte = ? AND personne_id = ? AND jour = ?", [heure, qui.compte, qui.id, jour]);
  return heure;
}

async function requirePersonne(qui: Qui): Promise<Personne> {
  const personne = (await listPersonnes(false)).find(p => p.id === qui.id && p.compte === qui.compte);
  if (!personne) throw new CreanceError("Ce compte n'existe plus.", 404);
  return personne;
}

/** Changes a day by hand; a day left empty is erased. Returns what it was before. */
export async function corrigerJour(
  qui: Qui, data: Pick<Presence, "jour" | "arrivee" | "depart" | "conge" | "motif">, par: string
): Promise<{ nom: string; avant: Presence | null }> {
  await ensurePresenceSchema();
  if (data.conge && data.arrivee) throw new CreanceError("Un jour de congé n'a pas d'heure d'arrivée.");
  if (data.depart && !data.arrivee) throw new CreanceError("Indiquez l'heure d'arrivée.");
  if (data.arrivee && data.depart && data.depart < data.arrivee) throw new CreanceError("Le départ est avant l'arrivée.");
  if (data.arrivee && data.jour > maintenant().jour) throw new CreanceError("Ce jour n'est pas encore arrivé.");
  const { nom } = await requirePersonne(qui);
  const avant   = await lireJour(qui, data.jour);
  if (!data.arrivee && !data.conge) {
    await db.execute("DELETE FROM presences WHERE compte = ? AND personne_id = ? AND jour = ?", [qui.compte, qui.id, data.jour]);
  } else {
    await db.execute(
      `INSERT INTO presences (compte, personne_id, jour, arrivee, depart, conge, corrige_par, motif) VALUES (?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE arrivee = VALUES(arrivee), depart = VALUES(depart), conge = VALUES(conge), corrige_par = VALUES(corrige_par), motif = VALUES(motif)`,
      [qui.compte, qui.id, data.jour, data.arrivee, data.depart, data.conge ? 1 : 0, par.slice(0, 150), data.motif]
    );
  }
  return { nom, avant };
}

/** Valid from `depuis` until the next change; the days before keep their own hours. */
export async function setHoraires(qui: Qui, depuis: string, semaine: Semaine): Promise<{ nom: string }> {
  await ensurePresenceSchema();
  const { nom } = await requirePersonne(qui);
  await db.execute(
    "INSERT INTO presence_horaires (compte, personne_id, depuis, semaine) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE semaine = VALUES(semaine)",
    [qui.compte, qui.id, depuis, JSON.stringify(semaine)]
  );
  return { nom };
}
