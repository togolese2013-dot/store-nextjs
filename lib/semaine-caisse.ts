import { prevuLe, type Horaire } from "./presence-regles";

// The till of a seller runs by the week, Monday to Sunday. The money is handed over on the last
// day that person works, which is not the same for everyone. Togo is on UTC all year.

/** Without a schedule: Saturday, reminder at 5 pm */
const JOUR_DEFAUT = 5, FIN_DEFAUT = "18:00";
const AVANCE_MIN  = 60; // the reminder comes before the end of the day

export const plusJours = (jour: string, n: number) => new Date(Date.parse(`${jour}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export const lundiDe   = (jour: string) => plusJours(jour, -((new Date(`${jour}T00:00:00Z`).getUTCDay() + 6) % 7));

/** "Semaine du 21 au 27 décembre" */
export function nomSemaine(lundi: string): string {
  const date  = (jour: string, options: Intl.DateTimeFormatOptions) => new Date(`${jour}T00:00:00Z`).toLocaleDateString("fr-FR", { timeZone: "UTC", ...options });
  const fin   = plusJours(lundi, 6);
  const debut = date(lundi, lundi.slice(0, 7) === fin.slice(0, 7) ? { day: "numeric" } : { day: "numeric", month: "long" });
  return `Semaine du ${debut} au ${date(fin, { day: "numeric", month: "long" })}`;
}

export interface Planning { horaires: Horaire[]; /** Days off already known */ conges: string[] }

/** Last day worked in the week and time of the reminder. Null: off the whole week. */
export function finDeSemaine(lundi: string, { horaires, conges }: Planning): { jour: string; rappel: string } | null {
  const jours = Array.from({ length: 7 }, (_, i) => plusJours(lundi, i));
  const connu = horaires.some(h => h.depuis <= jours[6]);
  const fin   = (jour: string) => (connu ? prevuLe(horaires, jour)?.[1] : jour === jours[JOUR_DEFAUT] ? FIN_DEFAUT : undefined);
  const jour  = jours.filter(j => !conges.includes(j) && fin(j)).pop();
  if (!jour) return null;
  const [h, m]  = fin(jour)!.split(":").map(Number);
  const minutes = Math.max(0, h * 60 + m - AVANCE_MIN);
  return { jour, rappel: `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}` };
}

export interface Rappel {
  /** Monday of the week concerned */
  semaine: string;
  /** Still to be handed over, what waits for an answer left out */
  montant: number;
  /** The till has not been counted at the end of that week */
  cloture: boolean;
  /** The last day worked is over */
  retard:  boolean;
}

interface Etat {
  /** "2026-12-26 17:00" */
  maintenant:  string;
  planning:    Planning;
  /** Cash in the till that is not handed over yet */
  dispo:       number;
  /** Part of it that was already there on Monday */
  avant:       number;
  /** Day of the last count */
  cloture_le:  string | null;
  /** Whether cash moved during this week, and during the one before */
  actif:       boolean;
  actif_avant: boolean;
}

/** What the seller still has to do for the week that ends, or for the one before. */
export function rappelDe({ maintenant, planning, dispo, avant, cloture_le, actif, actif_avant }: Etat): Rappel | null {
  const aujourdhui = maintenant.slice(0, 10), lundi = lundiDe(aujourdhui);
  const build = (semaine: string, montant: number, cloture: boolean, retard: boolean): Rappel | null =>
    montant >= 0.01 || cloture ? { semaine, montant: Math.max(0, montant), cloture, retard } : null;

  const fin = finDeSemaine(lundi, planning);
  if (fin && maintenant >= `${fin.jour} ${fin.rappel}`) {
    return build(lundi, dispo, actif && (cloture_le ?? "") < fin.jour, aujourdhui > fin.jour);
  }
  const precedent = plusJours(lundi, -7);
  const finAvant  = finDeSemaine(precedent, planning)?.jour ?? plusJours(lundi, -1);
  return build(precedent, Math.min(dispo, avant), actif_avant && (cloture_le ?? "") < finAvant, true);
}
