import type mysql from "mysql2/promise";
import { FACTURE_PAYEE_SQL } from "./admin-db";
import { CreanceError } from "./creances";
import { db } from "./db";
import { ensureVentesSchema, type Compte } from "./ventes";

// Commissions of the sellers and of the sales representatives. A sale counts in the month where
// it is entirely paid, a return in the month where it is made. Once a month is over, an
// administrator validates each commission: its amount no longer moves, then it is marked as paid.
// Marking it as paid writes nothing in the cash register.

export type TypeCommission = "vendeur" | "commercial";

export interface Periode {
  id:         number;
  statut:     "validee" | "payee";
  base:       number;
  taux:       number;
  montant:    number;
  valide_par: string;
  valide_le:  string;
  paye_par:   string | null;
  paye_le:    string | null;
}

export interface LigneCommission {
  type:    TypeCommission;
  compte:  Compte | "";
  id:      number;
  nom:     string;
  ventes:  number;
  base:    number; // paid sales, returns taken off
  taux:    number; // percent
  montant: number;
  periode: Periode | null;
}

let schemaReady: Promise<void> | null = null;

export function ensureCommissionsSchema(): Promise<void> {
  schemaReady ??= createSchema().catch(err => { schemaReady = null; throw err; });
  return schemaReady;
}

async function createSchema(): Promise<void> {
  await ensureVentesSchema();
  await db.execute(`
    CREATE TABLE IF NOT EXISTS commission_periodes (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      type        ENUM('vendeur','commercial') NOT NULL,
      compte      VARCHAR(10)   NOT NULL DEFAULT '',
      personne_id INT           NOT NULL,
      nom         VARCHAR(150)  NOT NULL,
      mois        DATE          NOT NULL,
      base        DECIMAL(15,2) NOT NULL,
      taux        DECIMAL(5,2)  NOT NULL,
      montant     DECIMAL(15,2) NOT NULL,
      statut      ENUM('validee','payee') NOT NULL DEFAULT 'validee',
      valide_par  VARCHAR(150)  NOT NULL,
      valide_le   DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
      paye_par    VARCHAR(150)  NULL,
      paye_le     DATETIME      NULL,
      UNIQUE KEY uq_cper (type, compte, personne_id, mois),
      INDEX idx_cper_mois (mois)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  try {
    // Sales made before a product was given to a representative do not count for them
    await db.execute("ALTER TABLE commercial_produits ADD COLUMN depuis DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP");
  } catch (err) {
    if ((err as { code?: string }).code !== "ER_DUP_FIELDNAME") throw err;
  }
}

/**
 * Sales entirely paid. `net`: articles only, a website order counts once delivered.
 * `payee_le`: day of the last payment, and not before the delivery.
 */
const ENCAISSEES_SQL = `
  SELECT f.id, f.created_at AS vendue_le, f.items, f.admin_id, COALESCE(f.source, '') = 'site_order' AS site,
         COALESCE(f.vendeur_compte, IF(au.id IS NOT NULL, 'admin', 'staff')) AS compte,
         IF(f.source = 'site_order', GREATEST(0, f.sous_total - COALESCE(o.coupon_remise, 0)), f.total) AS net,
         GREATEST(COALESCE((SELECT MAX(fp.created_at) FROM facture_paiements fp WHERE fp.facture_id = f.id), f.created_at),
                  COALESCE(IF(f.source = 'site_order', o.delivered_at, NULL), f.created_at)) AS payee_le
  FROM factures f
  LEFT JOIN admin_users au ON au.id = f.admin_id
  LEFT JOIN orders o ON o.id = f.order_id
  WHERE ${FACTURE_PAYEE_SQL} AND f.statut NOT IN ('annule', 'brouillon') AND f.retour_de IS NULL
    AND (COALESCE(f.source, '') <> 'site_order' OR o.status = 'delivered')`;

/** What counts in a month: each sale paid in it, and each return made in it. Returns are negative. */
const MOUVEMENTS_SQL = `
  WITH v AS (${ENCAISSEES_SQL})
  SELECT v.id, v.vendue_le, v.admin_id, v.compte, v.site, v.items, v.net, 0 AS retour
  FROM v WHERE v.payee_le >= ? AND v.payee_le < ? + INTERVAL 1 MONTH
  UNION ALL
  SELECT v.id, v.vendue_le, v.admin_id, v.compte, v.site, r.items, r.total, 1
  FROM v JOIN factures r ON r.retour_de = v.id AND r.statut <> 'annule'
  WHERE GREATEST(r.created_at, v.payee_le) >= ? AND GREATEST(r.created_at, v.payee_le) < ? + INTERVAL 1 MONTH`;

const quatreFois = (mois: string) => Array<string>(4).fill(`${mois}-01`);

export const calculerCommission = (base: number, taux: number) => Math.max(0, Math.round((base * taux) / 100));

const clePersonne = (compte: unknown, id: unknown) => `${compte}_${id}`;

/** Shop sales paid in the month, for each seller ("compte_id"). */
export async function getEncaisseVendeurs(mois: string): Promise<Map<string, { nom: string; base: number; ventes: number }>> {
  await ensureCommissionsSchema();
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT m.admin_id, m.compte, MAX(COALESCE(IF(m.compte = 'admin', au.nom, u.nom), '')) AS nom, SUM(m.net) AS base, SUM(m.retour = 0) AS ventes
     FROM (${MOUVEMENTS_SQL}) m LEFT JOIN admin_users au ON au.id = m.admin_id LEFT JOIN utilisateurs u ON u.id = m.admin_id
     WHERE m.site = 0 AND m.admin_id IS NOT NULL GROUP BY m.admin_id, m.compte`, quatreFois(mois)
  );
  return new Map(rows.map(r => [clePersonne(r.compte, r.admin_id), { nom: String(r.nom), base: Math.round(Number(r.base)), ventes: Number(r.ventes) }]));
}

const toPeriode = (r: mysql.RowDataPacket): Periode => ({
  id: Number(r.id), statut: r.statut, base: Number(r.base), taux: Number(r.taux), montant: Number(r.montant),
  valide_par: String(r.valide_par), valide_le: new Date(r.valide_le).toISOString(),
  paye_par: r.paye_par ?? null, paye_le: r.paye_le ? new Date(r.paye_le).toISOString() : null,
});

/** Commissions already validated for a month, by person ("compte_id"). */
export async function getPeriodes(type: TypeCommission, mois: string): Promise<Map<string, Periode & { nom: string }>> {
  await ensureCommissionsSchema();
  const [rows] = await db.query<mysql.RowDataPacket[]>("SELECT * FROM commission_periodes WHERE type = ? AND mois = ?", [type, `${mois}-01`]);
  return new Map(rows.map(r => [clePersonne(r.compte, r.personne_id), { ...toPeriode(r), nom: String(r.nom) }]));
}

interface Mouvement { id: number; vendue_le: Date; net: number; retour: boolean; items: { produit_id: number; total: number }[] }
interface Attribution { commercial_id: number; produit_id: number; depuis: Date }

/** Share of the paid sales that comes from the products of each representative, discounts of the whole sale included. */
export function repartir(mouvements: Mouvement[], attributions: Attribution[]): Map<number, { base: number; ventes: number }> {
  const parProduit = new Map<number, Attribution[]>();
  for (const a of attributions) parProduit.set(a.produit_id, [...(parProduit.get(a.produit_id) ?? []), a]);
  const result = new Map<number, { base: number; ventes: Set<number> }>();
  for (const m of mouvements) {
    const somme = m.items.reduce((s, i) => s + i.total, 0);
    if (!somme) continue;
    for (const item of m.items) {
      for (const a of parProduit.get(item.produit_id) ?? []) {
        if (m.vendue_le < a.depuis) continue;
        const r = result.get(a.commercial_id) ?? { base: 0, ventes: new Set<number>() };
        r.base += (item.total / somme) * m.net;
        if (!m.retour) r.ventes.add(m.id);
        result.set(a.commercial_id, r);
      }
    }
  }
  return new Map([...result].map(([id, r]) => [id, { base: Math.round(r.base), ventes: r.ventes.size }]));
}

export async function getCommissionsCommerciaux(mois: string): Promise<LigneCommission[]> {
  const periodes = await getPeriodes("commercial", mois);
  const [[commerciaux], [attributions]] = await Promise.all([
    db.query<mysql.RowDataPacket[]>("SELECT id, nom, taux_commission, actif FROM commerciaux ORDER BY nom"),
    db.query<mysql.RowDataPacket[]>("SELECT commercial_id, produit_id, depuis FROM commercial_produits"),
  ]);
  // Nothing to share out: the sales are not read
  const [mouvements] = attributions.length === 0 ? [[]] : await db.query<mysql.RowDataPacket[]>(MOUVEMENTS_SQL, quatreFois(mois));
  const parts = repartir(
    mouvements.map(m => ({
      id: Number(m.id), vendue_le: new Date(m.vendue_le), net: Number(m.net), retour: Number(m.retour) === 1,
      items: ((typeof m.items === "string" ? JSON.parse(m.items) : m.items ?? []) as Record<string, unknown>[])
        .map(i => ({ produit_id: Number(i.produit_id ?? 0), total: Number(i.total ?? 0) })),
    })),
    attributions.map(a => ({ commercial_id: Number(a.commercial_id), produit_id: Number(a.produit_id), depuis: new Date(a.depuis) })),
  );
  return commerciaux
    .map((c): LigneCommission => {
      const { base, ventes } = parts.get(Number(c.id)) ?? { base: 0, ventes: 0 };
      const taux = Number(c.taux_commission);
      return {
        type: "commercial", compte: "", id: Number(c.id), nom: String(c.nom), ventes, base, taux,
        montant: calculerCommission(base, taux), periode: periodes.get(clePersonne("", c.id)) ?? null,
      };
    })
    .filter((c, i) => Number(commerciaux[i].actif) === 1 || c.base !== 0 || c.periode);
}

export const moisActuel = () => new Date().toISOString().slice(0, 7); // Togo is on UTC

/** `attendu`: amount on the administrator's screen, refused when the sales have changed since. */
export async function validerCommission(ligne: LigneCommission | undefined, mois: string, attendu: number, par: string): Promise<void> {
  if (mois >= moisActuel()) throw new CreanceError("Ce mois n'est pas terminé : validez la commission le mois prochain.");
  if (!ligne) throw new CreanceError("Cette personne n'a pas de commission ce mois-ci.", 404);
  if (ligne.periode) throw new CreanceError("Cette commission est déjà validée.", 409);
  if (ligne.montant <= 0) throw new CreanceError("Il n'y a pas de commission à valider.");
  if (ligne.montant !== attendu) throw new CreanceError("Le montant a changé. Rechargez la page.", 409);
  try {
    await db.execute(
      "INSERT INTO commission_periodes (type, compte, personne_id, nom, mois, base, taux, montant, valide_par) VALUES (?,?,?,?,?,?,?,?,?)",
      [ligne.type, ligne.compte, ligne.id, ligne.nom.slice(0, 150), `${mois}-01`, ligne.base, ligne.taux, ligne.montant, par.slice(0, 150)]
    );
  } catch (err) {
    if ((err as { code?: string }).code === "ER_DUP_ENTRY") throw new CreanceError("Cette commission est déjà validée.", 409);
    throw err;
  }
}

interface Resume { nom: string; mois: string; montant: number }

async function readPeriode(id: number): Promise<Resume> {
  await ensureCommissionsSchema();
  const [[row]] = await db.execute<mysql.RowDataPacket[]>("SELECT nom, DATE_FORMAT(mois, '%Y-%m') AS mois, montant FROM commission_periodes WHERE id = ?", [id]);
  if (!row) throw new CreanceError("Cette commission n'est plus validée. Rechargez la page.", 404);
  return { nom: String(row.nom), mois: String(row.mois), montant: Number(row.montant) };
}

export async function payerCommission(id: number, par: string): Promise<Resume> {
  const periode = await readPeriode(id);
  const [result] = await db.execute<mysql.ResultSetHeader>(
    "UPDATE commission_periodes SET statut = 'payee', paye_par = ?, paye_le = NOW() WHERE id = ? AND statut = 'validee'", [par.slice(0, 150), id]
  );
  if (result.affectedRows === 0) throw new CreanceError("Cette commission est déjà payée.", 409);
  return periode;
}

/** The commission follows the sales again. Not once it is paid. */
export async function annulerValidation(id: number): Promise<Resume> {
  const periode = await readPeriode(id);
  const [result] = await db.execute<mysql.ResultSetHeader>("DELETE FROM commission_periodes WHERE id = ? AND statut = 'validee'", [id]);
  if (result.affectedRows === 0) throw new CreanceError("Cette commission est déjà payée.", 409);
  return periode;
}
