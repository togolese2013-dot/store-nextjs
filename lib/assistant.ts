import type mysql from "mysql2/promise";
import { getCreances } from "./creances";
import { db, formatPrice } from "./db";

// Figures of the Assistant page. Everything here is computed from the database and read only;
// Claude (backend/lib/daily-summary.ts) only puts these figures into words.

export const HISTORY_DAYS = 90; // sales looked at to estimate the pace of a product
const ALERT_DAYS   = 30; // less stock than this many days: something to do
const TARGET_DAYS  = 60; // a purchase brings the stock back to this many days
const PERIOD_DAYS  = 30; // sales comparison and anomalies
const MIN_VENTES   = 2;  // a single sale says nothing about a pace

export interface Prevision {
  produit_id: number;
  nom:        string;
  vendus:     number; // units sold over the history
  jours:      number; // days of stock left: shop + warehouse to buy, shop only to transfer
  quantite:   number; // suggested quantity
}

export interface Anomalie {
  type:       "doublon" | "remise" | "stock_negatif";
  titre:      string;
  detail:     string;
  href:       string;
}

export interface Impaye { id: number; reference: string; client: string; reste: number; age: number }

export interface PeriodeVentes { nombre: number; ca: number; panier: number }

export interface VariationProduit { nom: string; avant: number; maintenant: number }

export interface AssistantData {
  acheter:       Prevision[];
  transferer:    Prevision[];
  sans_prevision: number; // sold, but too rarely to forecast
  anomalies:     Anomalie[];
  impayes:       Impaye[]; // oldest first
  du:            number;
  ventes:        PeriodeVentes;
  ventes_avant:  PeriodeVentes;
  hausses:       VariationProduit[];
  baisses:       VariationProduit[];
}

export interface ResumeIA { jour: string; aujourdhui: boolean; resume: string; ventes: string }

// ─── Stock ────────────────────────────────────────────────────────────────────

export async function getPrevisions(): Promise<Pick<AssistantData, "acheter" | "transferer" | "sans_prevision">> {
  // Cancelled sales give their units back. A product with variants holds its stock in them.
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT p.id, p.nom, s.unites, s.ventes,
            COALESCE(v.boutique, bs.quantite, 0)                AS boutique,
            GREATEST(0, COALESCE(v.magasin, p.stock_magasin, 0)) AS magasin,
            LEAST(?, GREATEST(30, DATEDIFF(NOW(), p.date_creation))) AS periode
     FROM produits p
     JOIN (
       SELECT produit_id,
              SUM(IF(type = 'sortie', quantite, -quantite)) AS unites,
              SUM(IF(type = 'sortie', 1, -1))               AS ventes
       FROM boutique_mouvements
       WHERE (type = 'sortie' OR (type = 'entree' AND motif IN ('Annulation vente', 'Annulation commande', 'Retour client')))
         AND created_at >= NOW() - INTERVAL ? DAY
       GROUP BY produit_id
     ) s ON s.produit_id = p.id
     LEFT JOIN boutique_stock bs ON bs.produit_id = p.id
     LEFT JOIN (
       SELECT produit_id, SUM(stock_boutique) AS boutique, SUM(stock) AS magasin
       FROM product_variants GROUP BY produit_id
     ) v ON v.produit_id = p.id
     WHERE p.actif = 1 AND p.entrepot_id IS NULL AND s.unites > 0`,
    [HISTORY_DAYS, HISTORY_DAYS]
  );

  const acheter: Prevision[] = [];
  const transferer: Prevision[] = [];
  let sans_prevision = 0;
  for (const r of rows) {
    if (Number(r.ventes) < MIN_VENTES) { sans_prevision++; continue; }
    const boutique = Math.max(0, Number(r.boutique));
    const magasin  = Number(r.magasin);
    const parJour  = Number(r.unites) / Number(r.periode);
    const base     = { produit_id: Number(r.id), nom: (r.nom as string).trim(), vendus: Number(r.unites) };
    if ((boutique + magasin) / parJour < ALERT_DAYS) {
      acheter.push({ ...base, jours: Math.floor((boutique + magasin) / parJour),
        quantite: Math.max(1, Math.ceil(parJour * TARGET_DAYS - boutique - magasin)) });
    } else if (boutique / parJour < ALERT_DAYS) {
      transferer.push({ ...base, jours: Math.floor(boutique / parJour),
        quantite: Math.min(magasin, Math.max(1, Math.ceil(parJour * ALERT_DAYS - boutique))) });
    }
  }
  const urgent = (a: Prevision, b: Prevision) => a.jours - b.jours || b.vendus - a.vendus;
  return { acheter: acheter.sort(urgent), transferer: transferer.sort(urgent), sans_prevision };
}

// ─── Anomalies ────────────────────────────────────────────────────────────────

async function getAnomalies(): Promise<Anomalie[]> {
  const [[doublons], [remises], [negatifs]] = await Promise.all([
    db.query<mysql.RowDataPacket[]>(
      `SELECT b.id, a.reference AS premiere, b.reference, b.total
       FROM factures a
       JOIN factures b ON b.id > a.id AND b.client_nom <=> a.client_nom AND b.client_tel <=> a.client_tel
                      AND b.total = a.total AND b.items = a.items
                      AND b.created_at <= a.created_at + INTERVAL 10 MINUTE
       WHERE a.created_at >= NOW() - INTERVAL ? DAY AND a.statut <> 'annule' AND b.statut <> 'annule' AND a.retour_de IS NULL
       ORDER BY b.id DESC`, [PERIOD_DAYS]),
    db.query<mysql.RowDataPacket[]>(
      // A coupon or loyalty points are decided by the shop, not by the seller
      `SELECT id, reference, (remise - COALESCE(coupon_montant, 0) - COALESCE(points_montant, 0)) AS remise, ROUND((remise - COALESCE(coupon_montant, 0) - COALESCE(points_montant, 0)) / sous_total * 100) AS pourcent
       FROM factures
       WHERE created_at >= NOW() - INTERVAL ? DAY AND statut <> 'annule' AND sous_total > 0 AND (remise - COALESCE(coupon_montant, 0) - COALESCE(points_montant, 0)) > sous_total * 0.2
       ORDER BY id DESC`, [PERIOD_DAYS]),
    db.query<mysql.RowDataPacket[]>(
      `SELECT p.id, p.nom, LEAST(COALESCE(p.stock_magasin, 0), COALESCE(bs.quantite, 0), COALESCE(v.mini, 0)) AS stock
       FROM produits p
       LEFT JOIN boutique_stock bs ON bs.produit_id = p.id
       LEFT JOIN (
         SELECT produit_id, MIN(LEAST(stock, stock_boutique)) AS mini FROM product_variants GROUP BY produit_id
       ) v ON v.produit_id = p.id
       WHERE p.entrepot_id IS NULL
       HAVING stock < 0`),
  ]);
  return [
    ...negatifs.map((r): Anomalie => ({
      type: "stock_negatif", titre: (r.nom as string).trim(), detail: `Stock négatif : ${Number(r.stock)}`,
      href: `/admin/products/${r.id}`,
    })),
    ...doublons.map((r): Anomalie => ({
      type: "doublon", titre: `Vente ${r.reference}`,
      detail: `Identique à ${r.premiere}, à moins de 10 minutes (${formatPrice(Number(r.total))})`,
      href: `/admin/ventes/${r.id}`,
    })),
    ...remises.map((r): Anomalie => ({
      type: "remise", titre: `Vente ${r.reference}`,
      detail: `Remise de ${Number(r.pourcent)} % (${formatPrice(Number(r.remise))})`,
      href: `/admin/ventes/${r.id}`,
    })),
  ];
}

// ─── Sales ────────────────────────────────────────────────────────────────────

// Same rule as the reports: a website order counts once delivered
export const VENTE_COMPTEE_SQL = `f.statut <> 'annule' AND (COALESCE(f.source, '') <> 'site_order' OR EXISTS (
  SELECT 1 FROM orders o WHERE o.id = f.order_id AND o.status = 'delivered'))`;
const VENTE_SQL = `${VENTE_COMPTEE_SQL}
  AND f.created_at >= NOW() - INTERVAL ${PERIOD_DAYS * 2} DAY`;
const RECENT_SQL = `f.created_at >= NOW() - INTERVAL ${PERIOD_DAYS} DAY`;

async function getVentes(): Promise<Pick<AssistantData, "ventes" | "ventes_avant" | "hausses" | "baisses">> {
  const [[totaux], [produits]] = await Promise.all([
    db.query<mysql.RowDataPacket[]>(
      `SELECT ${RECENT_SQL} AS recent, COUNT(IF(f.retour_de IS NULL, 1, NULL)) AS nombre, COALESCE(SUM(f.total), 0) AS ca
       FROM factures f WHERE ${VENTE_SQL} GROUP BY recent`),
    db.query<mysql.RowDataPacket[]>(
      `SELECT COALESCE(MAX(p.nom), MAX(j.nom)) AS nom, -- the product, not one of its variants
              SUM(IF(${RECENT_SQL}, j.total, 0)) AS maintenant,
              SUM(IF(${RECENT_SQL}, 0, j.total)) AS avant
       FROM factures f, JSON_TABLE(f.items, '$[*]' COLUMNS (
         nom        VARCHAR(255)  PATH '$.nom',
         produit_id INT           PATH '$.produit_id',
         total      DECIMAL(12,2) PATH '$.total' DEFAULT '0' ON EMPTY
       )) AS j
       LEFT JOIN produits p ON p.id = j.produit_id
       WHERE ${VENTE_SQL} AND j.nom IS NOT NULL
       GROUP BY COALESCE(CAST(j.produit_id AS CHAR), j.nom)`),
  ]);
  const periode = (recent: number): PeriodeVentes => {
    const row    = totaux.find(r => Number(r.recent) === recent);
    const nombre = Number(row?.nombre ?? 0);
    const ca     = Math.round(Number(row?.ca ?? 0));
    return { nombre, ca, panier: nombre ? Math.round(ca / nombre) : 0 };
  };
  const variations = produits
    .map((r): VariationProduit => ({ nom: (r.nom as string).trim(), avant: Math.round(Number(r.avant)), maintenant: Math.round(Number(r.maintenant)) }))
    .sort((a, b) => (b.maintenant - b.avant) - (a.maintenant - a.avant));
  return {
    ventes:       periode(1),
    ventes_avant: periode(0),
    hausses:      variations.filter(v => v.maintenant > v.avant).slice(0, 3),
    baisses:      variations.filter(v => v.maintenant < v.avant).slice(-3).reverse(),
  };
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export async function getAssistantData(): Promise<AssistantData> {
  const [previsions, anomalies, ventes, { creances, totaux }] = await Promise.all([
    getPrevisions(), getAnomalies(), getVentes(), getCreances(),
  ]);
  const impayes = creances
    .map((c): Impaye => ({
      id: c.id, reference: c.reference, client: c.client_nom.trim(), reste: c.reste,
      age: Math.max(0, Math.floor((Date.now() - Date.parse(c.date_vente)) / 86_400_000)),
    }))
    .sort((a, b) => b.age - a.age);
  return { ...previsions, anomalies, ...ventes, impayes, du: totaux.du };
}

/** Change in %, null when there is nothing to compare with. */
export function evolution(maintenant: number, avant: number): number | null {
  return avant > 0 ? Math.round(((maintenant - avant) / avant) * 100) : null;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

/** Summary shown while Claude has not written a recent one. */
export function resumeCalcule(d: AssistantData): string {
  const pct = evolution(d.ventes.ca, d.ventes_avant.ca);
  const tendance = pct === null ? "" : pct === 0 ? ", comme les 30 jours d'avant" : `, ${Math.abs(pct)} % de ${pct > 0 ? "plus" : "moins"} que les 30 jours d'avant`;
  const taches = [
    d.acheter.length    && `racheter ${plural(d.acheter.length, "produit")}`,
    d.transferer.length && `transférer ${plural(d.transferer.length, "produit")} du magasin`,
    d.impayes.length    && `encaisser ${plural(d.impayes.length, "vente")}`,
    d.anomalies.length  && `vérifier ${plural(d.anomalies.length, "anomalie")}`,
  ].filter(Boolean);
  return `${formatPrice(d.ventes.ca)} de ventes sur 30 jours${tendance}.` + (taches.length ? ` À faire : ${taches.join(", ")}.` : "");
}

/** Last summary written by Claude, if it is from today or yesterday. */
export async function getResumeIA(): Promise<ResumeIA | null> {
  try {
    const [rows] = await db.query<mysql.RowDataPacket[]>(
      `SELECT DATE_FORMAT(jour, '%Y-%m-%d') AS jour, jour = UTC_DATE() AS aujourdhui, resume, ventes
       FROM ia_resumes WHERE jour >= UTC_DATE() - INTERVAL 1 DAY ORDER BY jour DESC LIMIT 1`);
    const r = rows[0];
    return r ? { jour: r.jour, aujourdhui: Number(r.aujourdhui) === 1, resume: r.resume, ventes: r.ventes } : null;
  } catch (err) {
    // The backend creates the table when it starts
    if ((err as { code?: string }).code === "ER_NO_SUCH_TABLE") return null;
    throw err;
  }
}
