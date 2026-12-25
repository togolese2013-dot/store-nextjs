/** Attendance: rules shared by the API and the screen. Togo is on UTC, so times are read as they are stored. */

export const JOURS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"] as const;
/** Minutes after the expected time before an arrival counts as late */
export const TOLERANCE = 5;

/** [start, end] as "08:00", or null on a day off. Monday first. */
export type Semaine = ([string, string] | null)[];

export interface Horaire { depuis: string; semaine: Semaine }

export interface Presence {
  jour:        string; // YYYY-MM-DD
  arrivee:     string | null; // "08:02"
  depart:      string | null;
  conge:       boolean;
  /** Administrator who changed the day by hand */
  corrige_par: string | null;
  motif:       string | null;
}

export type EtatJour = "present" | "conge" | "absent" | "repos" | "a_venir";

export interface BilanJour {
  jour:         string;
  etat:         EtatJour;
  prevu:        [string, string] | null;
  presence:     Presence | null;
  retard:       number; // minutes, 0 within the tolerance
  minutes:      number; // worked, 0 while the departure is missing
  depart_oublie: boolean;
}

export const isHeure = (value: unknown): value is string => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const enMinutes = (heure: string) => Number(heure.slice(0, 2)) * 60 + Number(heure.slice(3));

export const duree = (minutes: number) => {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return h === 0 ? `${m} min` : `${h} h${m ? ` ${String(m).padStart(2, "0")}` : ""}`;
};

/** Hours expected on a day: those of the last schedule set on or before it. */
export function prevuLe(horaires: Horaire[], jour: string): [string, string] | null {
  const horaire = horaires.filter(h => h.depuis <= jour).sort((a, b) => b.depuis.localeCompare(a.depuis))[0];
  return horaire?.semaine[(new Date(`${jour}T00:00:00Z`).getUTCDay() + 6) % 7] ?? null;
}

export function bilanJour(jour: string, horaires: Horaire[], presence: Presence | null, aujourdhui: string): BilanJour {
  const prevu = prevuLe(horaires, jour);
  const { arrivee = null, depart = null } = presence ?? {};
  const ecart = arrivee && prevu ? enMinutes(arrivee) - enMinutes(prevu[0]) : 0;
  return {
    jour, prevu, presence,
    etat: arrivee ? "present" : presence?.conge ? "conge" : !prevu ? "repos" : jour < aujourdhui ? "absent" : "a_venir",
    retard:  ecart > TOLERANCE ? ecart : 0,
    minutes: arrivee && depart ? enMinutes(depart) - enMinutes(arrivee) : 0,
    depart_oublie: Boolean(arrivee && !depart && jour < aujourdhui),
  };
}

export interface BilanMois { jours: BilanJour[]; presents: number; minutes: number; retards: number; minutes_retard: number; absences: number; conges: number; oublis: number }

export function bilanMois(mois: string, horaires: Horaire[], presences: Presence[], aujourdhui: string): BilanMois {
  const [year, month] = mois.split("-").map(Number);
  const parJour = new Map(presences.map(p => [p.jour, p]));
  const jours   = Array.from({ length: new Date(Date.UTC(year, month, 0)).getUTCDate() }, (_, i) => {
    const jour = `${mois}-${String(i + 1).padStart(2, "0")}`;
    return bilanJour(jour, horaires, parJour.get(jour) ?? null, aujourdhui);
  });
  const count = (test: (j: BilanJour) => boolean) => jours.filter(test).length;
  return {
    jours, presents: count(j => j.etat === "present"), minutes: jours.reduce((s, j) => s + j.minutes, 0),
    retards: count(j => j.retard > 0), minutes_retard: jours.reduce((s, j) => s + j.retard, 0),
    absences: count(j => j.etat === "absent"), conges: count(j => j.etat === "conge"), oublis: count(j => j.depart_oublie),
  };
}
