import type mysql from "mysql2/promise";
import { db } from "./db";
import { ensureVentesSchema, type Compte } from "./ventes";

// Monthly goal and commission of each seller. Shop sales only; a return lowers the month it
// is made in, for the seller of the original sale.

export interface ObjectifVendeur {
  id:         number;
  compte:     Compte;
  nom:        string;
  ventes:     number;
  montant:    number;
  objectif:   number; // 0: none set
  taux:       number; // percent
  commission: number;
}

/** Older sales do not say which table the seller belongs to: same guess as the sales list. */
const COMPTE_SQL = "COALESCE(f.vendeur_compte, IF(au.id IS NOT NULL, 'admin', 'staff'))";

export async function getObjectifs(mois: string, only?: { id: number; compte: Compte }): Promise<ObjectifVendeur[]> {
  await ensureVentesSchema();
  const debut = `${mois}-01`;
  const [[comptes], [ventes], [regles]] = await Promise.all([
    db.query<mysql.RowDataPacket[]>(
      `SELECT id, 'admin' AS compte, nom FROM admin_users WHERE actif = 1 AND role <> 'livreur'
       UNION ALL
       SELECT id, 'staff', nom FROM utilisateurs WHERE actif = 1 AND permissions LIKE '%boutique%'`
    ),
    db.query<mysql.RowDataPacket[]>(
      `SELECT f.admin_id AS id, ${COMPTE_SQL} AS compte, MAX(COALESCE(IF(${COMPTE_SQL} = 'admin', au.nom, u.nom), '')) AS nom,
              SUM(f.total) AS montant, SUM(COALESCE(f.source, '') <> 'retour') AS ventes
       FROM factures f
       LEFT JOIN admin_users au ON au.id = f.admin_id
       LEFT JOIN utilisateurs u ON u.id = f.admin_id
       WHERE f.admin_id IS NOT NULL AND f.statut NOT IN ('annule', 'brouillon') AND COALESCE(f.source, '') <> 'site_order'
         AND f.created_at >= ? AND f.created_at < ? + INTERVAL 1 MONTH
       GROUP BY f.admin_id, ${COMPTE_SQL}`, [debut, debut]
    ),
    // A goal stays valid until the next one
    db.query<mysql.RowDataPacket[]>(
      `SELECT o.vendeur_id, o.compte, o.objectif, o.taux FROM vendeur_objectifs o
       WHERE o.mois = (SELECT MAX(x.mois) FROM vendeur_objectifs x
                       WHERE x.vendeur_id = o.vendeur_id AND x.compte = o.compte AND x.mois <= ?)`, [debut]
    ),
  ]);

  const keyOf  = (id: unknown, compte: unknown) => `${compte}_${id}`;
  const regle  = new Map(regles.map(r => [keyOf(r.vendeur_id, r.compte), r]));
  const vendus = new Map(ventes.map(v => [keyOf(v.id, v.compte), v]));
  const noms   = new Map([...ventes, ...comptes].map(c => [keyOf(c.id, c.compte), c])); // the account's own name wins
  return [...noms.entries()]
    .map(([key, c]): ObjectifVendeur => {
      const montant = Number(vendus.get(key)?.montant ?? 0);
      const taux    = Number(regle.get(key)?.taux ?? 0);
      return {
        id: Number(c.id), compte: c.compte, nom: String(c.nom), ventes: Number(vendus.get(key)?.ventes ?? 0), montant,
        objectif: Number(regle.get(key)?.objectif ?? 0), taux, commission: Math.max(0, Math.round((montant * taux) / 100)),
      };
    })
    .filter(v => !only || (v.id === only.id && v.compte === only.compte))
    .sort((a, b) => b.montant - a.montant || a.nom.localeCompare(b.nom, "fr"));
}

export async function setObjectif(
  data: { id: number; compte: Compte; mois: string; objectif: number; taux: number }
): Promise<void> {
  await ensureVentesSchema();
  await db.execute(
    `INSERT INTO vendeur_objectifs (vendeur_id, compte, mois, objectif, taux) VALUES (?,?,?,?,?)
     ON DUPLICATE KEY UPDATE objectif = VALUES(objectif), taux = VALUES(taux)`,
    [data.id, data.compte, `${data.mois}-01`, data.objectif, data.taux]
  );
}

export type MonObjectif = Pick<ObjectifVendeur, "objectif" | "montant"> & { mois: string };

/** Goal of one seller for the current month, null when none is set. */
export async function getMonObjectif(vendeur: { id: number; compte: Compte }): Promise<MonObjectif | null> {
  const mois = new Date().toISOString().slice(0, 7); // Togo is on UTC
  const [v]  = await getObjectifs(mois, vendeur);
  return v?.objectif ? { mois, objectif: v.objectif, montant: v.montant } : null;
}
