/** Rules about clients shared by the screens and the API. The API is the one that enforces them. */

// ── Loyalty points ────────────────────────────────────────────────────────────

/** Francs to pay to earn one point. */
export const FRANCS_PAR_POINT = 100;
/** Discount that one point gives, in francs. */
export const VALEUR_POINT = 2;
/** Points a client must own before using any. */
export const POINTS_MINIMUM = 100;

export const pointsGagnes = (paye: number) => Math.max(0, Math.floor(paye / FRANCS_PAR_POINT));
export const valeurPoints = (points: number) => points * VALEUR_POINT;

export const formatPoints = (n: number) => `${n.toLocaleString("fr-FR")} point${Math.abs(n) > 1 ? "s" : ""}`;

/** Why these points cannot be used, or "" when they can. `montant`: what is left to pay before the points. */
export function refusPoints(points: number, solde: number, montant: number): string {
  if (points <= 0) return "";
  if (solde < POINTS_MINIMUM) return `Les points s'utilisent à partir de ${POINTS_MINIMUM}.`;
  if (points > solde) return `Ce client n'a que ${formatPoints(solde)}.`;
  if (valeurPoints(points) > montant) return "Les points dépassent le montant de la vente.";
  return "";
}

// ── Segments ──────────────────────────────────────────────────────────────────

/** Days without a sale after which a client has to be contacted again. */
export const JOURS_INACTIF = 90;
/** Total bought that makes a best client. */
export const TOTAL_MEILLEUR = 100_000;

export type Segment = "meilleur" | "fidele" | "nouveau" | "relancer" | "jamais";

export const SEGMENTS: Record<Segment, { label: string; pluriel: string }> = {
  meilleur: { label: "Meilleur client", pluriel: "Meilleurs clients" },
  fidele:   { label: "Fidèle",          pluriel: "Fidèles" },
  nouveau:  { label: "Nouveau",         pluriel: "Nouveaux" },
  relancer: { label: "À relancer",      pluriel: "À relancer" },
  jamais:   { label: "Jamais acheté",   pluriel: "Jamais acheté" },
};

export function segmentOf({ achats, total, jours }: { achats: number; total: number; jours: number | null }): Segment {
  if (achats === 0 || jours === null) return "jamais";
  if (jours > JOURS_INACTIF)          return "relancer";
  if (total >= TOTAL_MEILLEUR)        return "meilleur";
  return achats > 1 ? "fidele" : "nouveau";
}

export const PERIODES = [
  { key: "30j",      label: "30 jours" },
  { key: "90j",      label: "90 jours" },
  { key: "annee",    label: "Cette année" },
  { key: "toujours", label: "Depuis toujours" },
] as const;
export type Periode = typeof PERIODES[number]["key"];
export type Tri = "montant" | "achats";

// ── Birthdays: "MM-DD", the year is not asked ─────────────────────────────────

export const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
export const joursDuMois = (mois: number) => new Date(Date.UTC(2024, mois, 0)).getUTCDate(); // 2024: February has 29 days

export function isAnniversaire(value: string): boolean {
  const match = /^(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const mois = Number(match[1]), jour = Number(match[2]);
  return mois >= 1 && mois <= 12 && jour >= 1 && jour <= joursDuMois(mois);
}

export function formatAnniversaire(value: string): string {
  const [mois, jour] = value.split("-").map(Number);
  return `${jour === 1 ? "1er" : jour} ${MOIS[mois - 1]}`;
}

/** Days before the next birthday, 0 today. Lomé is on UTC all year. */
export function joursAvantAnniversaire(value: string, now = new Date()): number {
  const [mois, jour] = value.split("-").map(Number);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  for (const annee of [now.getUTCFullYear(), now.getUTCFullYear() + 1]) {
    // 29 February is wished on the 28th when the year has none
    const dernier = new Date(Date.UTC(annee, mois, 0)).getUTCDate();
    const date = Date.UTC(annee, mois - 1, Math.min(jour, dernier));
    if (date >= today) return Math.round((date - today) / 86_400_000);
  }
  return 366;
}
