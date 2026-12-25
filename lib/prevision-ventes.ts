import type mysql from "mysql2/promise";
import { VENTE_COMPTEE_SQL } from "./assistant";
import { db } from "./db";

// Forecast of the sales. Each day to come is worth the average of the same weekday over the last
// weeks. The same method is replayed on the past: its errors give the range shown.

const HISTORY_DAYS = 365;
const WEEKS        = 8;  // same weekdays averaged
const MIN_DAYS     = WEEKS * 7;
const MIN_ESSAIS   = 4;  // fewer replays say nothing about the error
const COUVERTURE   = 0.8; // share of the past errors that the range covers

export interface Fourchette { prevu: number; bas: number; haut: number }

export interface PrevisionVentes {
  /** Days of history before today */
  jours:   number;
  /** Null while the history is too short */
  mois:    (Fourchette & { realise: number }) | null;
  trente:  Fourchette | null;
  /** Median gap, in %, between the 30-day forecasts replayed on the past and what was really sold */
  ecart:   number | null;
  essais:  number;
  mois_dernier: number;
}

const sum = (list: number[]) => list.reduce((s, n) => s + n, 0);

/** Expected sales of the `horizon` days that follow `serie` (one amount per day, no gap). */
export function prevoir(serie: number[], horizon: number): number {
  let total = 0;
  for (let d = 0; d < horizon; d++) {
    const memes: number[] = [];
    for (let i = serie.length - 7 + (d % 7); i >= 0 && memes.length < WEEKS; i -= 7) memes.push(serie[i]);
    total += memes.length ? sum(memes) / memes.length : 0;
  }
  return total;
}

/** Gaps, as shares of the forecast, of the method replayed every week of the past, on the same weekdays. */
export function rejouer(serie: number[], horizon: number): number[] {
  const ecarts: number[] = [];
  for (let fin = serie.length - Math.ceil(horizon / 7) * 7; fin >= MIN_DAYS; fin -= 7) {
    const prevu = prevoir(serie.slice(0, fin), horizon), vendu = sum(serie.slice(fin, fin + horizon));
    // Nothing expected on a closing day: right when nothing was sold
    ecarts.push(prevu > 0 ? Math.abs(vendu - prevu) / prevu : vendu > 0 ? 1 : 0);
  }
  return ecarts.sort((a, b) => a - b);
}

const quantile = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * q) - 1)];

function fourchette(serie: number[], horizon: number): Fourchette | null {
  const ecarts = rejouer(serie, horizon);
  if (ecarts.length < MIN_ESSAIS) return null;
  const prevu = prevoir(serie, horizon), marge = prevu * quantile(ecarts, COUVERTURE);
  return { prevu: Math.round(prevu), bas: Math.max(0, Math.round(prevu - marge)), haut: Math.round(prevu + marge) };
}

export function calculerPrevision(serie: number[], aujourdhui: { date: string; montant: number }, totalMois: number, mois_dernier: number): PrevisionVentes {
  const ecarts = rejouer(serie, 30);
  const [year, month, day] = aujourdhui.date.split("-").map(Number);
  const restants = new Date(Date.UTC(year, month, 0)).getUTCDate() - day; // days of the month after today
  const finDuMois = fourchette(serie, restants + 1);
  // Today is not over: what is already sold comes off what is expected of today only, never off
  // the days that follow, or one exceptional day would cancel the rest of the month
  const jour  = Math.min(prevoir(serie, 1), finDuMois?.prevu ?? 0);
  const reste = (total: number) => {
    const part = finDuMois?.prevu ? total / finDuMois.prevu : 0;
    return Math.round(Math.max(0, jour * part - aujourdhui.montant) + ((finDuMois?.prevu ?? 0) - jour) * part);
  };
  return {
    jours: serie.length, essais: ecarts.length, mois_dernier,
    mois:   finDuMois && { realise: totalMois, prevu: totalMois + reste(finDuMois.prevu), bas: totalMois + reste(finDuMois.bas), haut: totalMois + reste(finDuMois.haut) },
    trente: fourchette(serie, 30),
    ecart:  ecarts.length >= MIN_ESSAIS ? Math.round(quantile(ecarts, 0.5) * 100) : null,
  };
}

export async function getPrevisionVentes(): Promise<PrevisionVentes> {
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT DATE_FORMAT(f.created_at, '%Y-%m-%d') AS jour, SUM(f.total) AS montant
     FROM factures f WHERE ${VENTE_COMPTEE_SQL} AND f.statut <> 'brouillon' AND f.created_at >= CURDATE() - INTERVAL ? DAY
     GROUP BY jour ORDER BY jour`, [HISTORY_DAYS]
  );
  const parJour = new Map(rows.map(r => [String(r.jour), Number(r.montant)]));
  const date    = new Date().toISOString().slice(0, 10); // Togo is on UTC
  const serie: number[] = [];
  if (rows.length) {
    for (let t = Date.parse(`${rows[0].jour}T00:00:00Z`); t < Date.parse(`${date}T00:00:00Z`); t += 86_400_000) {
      serie.push(parJour.get(new Date(t).toISOString().slice(0, 10)) ?? 0);
    }
  }
  const mois  = date.slice(0, 7);
  const avant = new Date(Date.UTC(Number(mois.slice(0, 4)), Number(mois.slice(5)) - 2, 1)).toISOString().slice(0, 7);
  const total = (m: string) => Math.round(sum([...parJour].filter(([jour]) => jour.startsWith(m)).map(([, montant]) => montant)));
  return calculerPrevision(serie, { date, montant: parJour.get(date) ?? 0 }, total(mois), total(avant));
}
