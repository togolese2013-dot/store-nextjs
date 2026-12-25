import type mysql from "mysql2/promise";
import { db } from "./db";
import {
  BC_PHONE_SQL, ensureBoutiqueClientsTable, FACTURE_CLIENT_ID_SQL, FACTURE_CLIENT_JOINS_SQL, FACTURE_PAYEE_SQL, FACTURE_VISIBLE_SQL,
  getBoutiqueClientById, getBoutiqueClientFactures, phoneKey, type BoutiqueClient, type Facture,
} from "./admin-db";
import { FRANCS_PAR_POINT, segmentOf, SEGMENTS, type Periode, type Segment, type Tri } from "./clients-regles";
import { ensureVentesSchema } from "./ventes";

// What each client bought, in the shop and on the website. Everything is worked out from the
// sales, so a cancellation or a return corrects the totals and the points by itself.

export type Executor = Pick<mysql.Connection, "query" | "execute">;

/** Setting holding the day the loyalty programme started: earlier sales give no points. */
export const DEBUT_POINTS = "fidelite_debut";

/**
 * One row per sale, with its returns taken off. `net`: what the client pays for the articles,
 * without the delivery. Cancelled sales, drafts and returns themselves are left out.
 */
export const VENTES_CLIENTS_SQL = `
  SELECT v.*, IF(v.payee AND v.created_at >= (SELECT CAST(\`value\` AS DATETIME) FROM settings WHERE \`key\` = '${DEBUT_POINTS}'),
                 FLOOR(GREATEST(v.net, 0) / ${FRANCS_PAR_POINT}), 0) AS points_gagnes
  FROM (
    SELECT f.id, f.reference, f.created_at, ${FACTURE_CLIENT_ID_SQL} AS client_id,
      IF(f.source = 'site_order', GREATEST(0, f.sous_total - COALESCE(_so.coupon_remise, 0)), f.total) + COALESCE(r.total, 0) AS net,
      COALESCE(r.total, 0) AS rendu,
      COALESCE(f.points_utilises, 0) + COALESCE(r.points, 0) AS points_utilises,
      (${FACTURE_PAYEE_SQL} AND (COALESCE(f.source, '') <> 'site_order' OR _so.status = 'delivered')) AS payee
    FROM factures f
    LEFT JOIN orders _so ON _so.id = f.order_id AND _so.status IN ('confirmed','shipped','delivered')
    LEFT JOIN (
      SELECT retour_de, SUM(total) AS total, SUM(COALESCE(points_utilises, 0)) AS points
      FROM factures WHERE retour_de IS NOT NULL AND statut <> 'annule' GROUP BY retour_de
    ) r ON r.retour_de = f.id
    ${FACTURE_CLIENT_JOINS_SQL}
    WHERE f.statut NOT IN ('annule', 'brouillon') AND f.retour_de IS NULL AND ${FACTURE_VISIBLE_SQL}
  ) v
  WHERE v.client_id IS NOT NULL`;

/** A sale entirely given back is no longer a purchase. */
const ACHAT_SQL = "(v.net > 0 OR v.rendu = 0)";

const PERIODE_SQL: Record<Periode, string> = {
  "30j":    "v.created_at >= CURDATE() - INTERVAL 30 DAY",
  "90j":    "v.created_at >= CURDATE() - INTERVAL 90 DAY",
  annee:    "v.created_at >= MAKEDATE(YEAR(CURDATE()), 1)",
  toujours: "TRUE",
};

export interface Achats {
  achats:  number;
  total:   number;
  premier: string | null; // YYYY-MM-DD
  dernier: string | null;
  jours:   number | null; // since the last purchase
}

const AUCUN_ACHAT: Achats = { achats: 0, total: 0, premier: null, dernier: null, jours: null };

export async function ensureSuiviSchema(): Promise<void> {
  await Promise.all([ensureBoutiqueClientsTable(), ensureVentesSchema()]);
}

export async function getAchats(options: { periode?: Periode; clientId?: number } = {}): Promise<Map<number, Achats>> {
  await ensureSuiviSchema();
  const { periode = "toujours", clientId } = options;
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT v.client_id, COUNT(*) AS achats, SUM(v.net) AS total,
            DATE_FORMAT(MIN(v.created_at), '%Y-%m-%d') AS premier, DATE_FORMAT(MAX(v.created_at), '%Y-%m-%d') AS dernier,
            DATEDIFF(CURDATE(), MAX(v.created_at)) AS jours
     FROM (${VENTES_CLIENTS_SQL}) v
     WHERE ${ACHAT_SQL} AND ${PERIODE_SQL[periode]} ${clientId ? "AND v.client_id = ?" : ""}
     GROUP BY v.client_id`, clientId ? [clientId] : []
  );
  return new Map(rows.map(r => [Number(r.client_id), {
    achats: Number(r.achats), total: Number(r.total), premier: r.premier, dernier: r.dernier, jours: Number(r.jours),
  }]));
}

// ─── Segments and best clients ────────────────────────────────────────────────

export interface ClientClasse { id: number; nom: string; segment: Segment; achats: number; dernier: string | null; total: number }
export interface Segmentation { total: number; segments: { segment: Segment; clients: number }[]; classement: ClientClasse[] }

export async function getSegmentation(periode: Periode, tri: Tri, limit = 50): Promise<Segmentation> {
  const toujours = await getAchats();
  const [[clients], choisis] = await Promise.all([
    db.query<mysql.RowDataPacket[]>("SELECT id, nom FROM boutique_clients"),
    periode === "toujours" ? toujours : getAchats({ periode }),
  ]);

  const counts = new Map<Segment, number>();
  const classement: ClientClasse[] = [];
  for (const c of clients) {
    const id = Number(c.id);
    // The segment never depends on the period shown
    const segment = segmentOf(toujours.get(id) ?? AUCUN_ACHAT);
    counts.set(segment, (counts.get(segment) ?? 0) + 1);
    const a = choisis.get(id);
    if (a) classement.push({ id, nom: String(c.nom), segment, achats: a.achats, dernier: a.dernier, total: a.total });
  }
  classement.sort((a, b) => tri === "achats" ? b.achats - a.achats || b.total - a.total : b.total - a.total || b.achats - a.achats);
  return {
    total: clients.length,
    segments: (Object.keys(SEGMENTS) as Segment[]).map(segment => ({ segment, clients: counts.get(segment) ?? 0 })),
    classement: classement.slice(0, limit),
  };
}

// ─── Client page ──────────────────────────────────────────────────────────────

export interface VenteClient extends Facture { net: number; points: number }

export interface FicheClient {
  client:   BoutiqueClient;
  segment:  Segment;
  achats:   Achats;
  reste:    number; // still owed on the sales
  ventes:   VenteClient[];
  produits: { nom: string; quantite: number }[];
  /** Kept on the website's own client card, found by the phone number */
  site:     { adresse: string | null; notes: string | null };
}

export async function getFicheClient(id: number): Promise<FicheClient | null> {
  await ensureSuiviSchema();
  const client = await getBoutiqueClientById(id);
  if (!client) return null;
  const tel = phoneKey(client.telephone);

  const [achats, factures, [lignes], [produits], [sites]] = await Promise.all([
    getAchats({ clientId: id }),
    getBoutiqueClientFactures(client),
    db.query<mysql.RowDataPacket[]>(`SELECT v.id, v.net - v.rendu AS montant, v.points_gagnes FROM (${VENTES_CLIENTS_SQL}) v WHERE v.client_id = ?`, [id]),
    // Returned articles are saved with a negative quantity
    db.query<mysql.RowDataPacket[]>(
      `SELECT j.nom, SUM(j.qty) AS quantite
       FROM factures f
       LEFT JOIN orders _so ON _so.id = f.order_id AND _so.status IN ('confirmed','shipped','delivered')
       ${FACTURE_CLIENT_JOINS_SQL}
       JOIN JSON_TABLE(f.items, '$[*]' COLUMNS (nom VARCHAR(255) PATH '$.nom', qty INT PATH '$.qty')) j
       WHERE f.statut NOT IN ('annule', 'brouillon') AND ${FACTURE_VISIBLE_SQL} AND ${FACTURE_CLIENT_ID_SQL} = ? AND j.nom IS NOT NULL
       GROUP BY j.nom HAVING quantite > 0 ORDER BY quantite DESC, j.nom LIMIT 10`, [id]),
    tel.length === 8
      ? db.query<mysql.RowDataPacket[]>(
          `SELECT bc.adresse, bc.notes FROM clients bc WHERE ${BC_PHONE_SQL} = ? ORDER BY bc.id LIMIT 1`, [tel])
      : [[]] as [mysql.RowDataPacket[]],
  ]);

  const byId = new Map(lignes.map(l => [Number(l.id), l]));
  const stats = achats.get(id) ?? AUCUN_ACHAT;
  return {
    client, segment: segmentOf(stats), achats: stats,
    reste:    Math.max(0, client.solde_manuel - client.solde),
    ventes:   factures.map(f => {
      const ligne = byId.get(f.id);
      return { ...f, net: Number(ligne?.montant ?? f.total), points: Number(ligne?.points_gagnes ?? 0) };
    }),
    produits: produits.map(p => ({ nom: String(p.nom), quantite: Number(p.quantite) })),
    site:     { adresse: sites[0]?.adresse || null, notes: sites[0]?.notes || null },
  };
}
