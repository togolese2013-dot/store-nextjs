import type mysql from "mysql2/promise";
import { getPrevisions, HISTORY_DAYS, VENTE_COMPTEE_SQL } from "@/lib/assistant";
import { getCreances } from "@/lib/creances";
import { db } from "@/lib/db";
import { getPrevisionVentes } from "@/lib/prevision-ventes";
import { parseJour } from "./handle";

// Calculations Claude may choose from to answer a question. All of them only read, and none
// returns the name, phone or reference of a client.

type Entree = Record<string, unknown>;

export interface Outil {
  name:         string;
  /** Shown under the answer */
  titre:        string;
  description:  string;
  input_schema: { type: "object"; properties: Record<string, unknown>; required: string[]; additionalProperties: false };
  run:          (input: Entree) => Promise<unknown>;
}

const LIMITE_MAX = 30;
const PERIODE = {
  du: { type: "string", description: "Premier jour, AAAA-MM-JJ" },
  au: { type: "string", description: "Dernier jour compris, AAAA-MM-JJ" },
};
const LIMITE = { type: "integer", description: `Nombre de lignes, de 1 à ${LIMITE_MAX}` };

function choix<T extends string>(value: unknown, options: readonly T[]): T {
  if (!options.includes(value as T)) throw new Error(`Valeur attendue : ${options.join(", ")}.`);
  return value as T;
}
const limite = (value: unknown) => Math.min(LIMITE_MAX, Math.max(1, Math.trunc(Number(value)) || 10));
const like   = (value: unknown) => `%${String(value ?? "").trim().slice(0, 80).replace(/[\\%_]/g, "\\$&")}%`;

function periode(input: Entree): [string, string] {
  const du = parseJour(input.du), au = parseJour(input.au);
  if (du > au) throw new Error("La période est à l'envers.");
  return [du, au];
}

const VENTES_SQL = `${VENTE_COMPTEE_SQL} AND f.statut <> 'brouillon' AND f.created_at >= ? AND f.created_at < ? + INTERVAL 1 DAY`;
const LIGNES_SQL = `JSON_TABLE(f.items, '$[*]' COLUMNS (
  nom VARCHAR(255) PATH '$.nom', produit_id INT PATH '$.produit_id',
  qty DECIMAL(12,2) PATH '$.qty' DEFAULT '0' ON EMPTY, total DECIMAL(12,2) PATH '$.total' DEFAULT '0' ON EMPTY)) AS j`;

/** How sales can be split. The words of the query are all here, none comes from Claude. */
const GROUPES = {
  jour:     { sql: "DATE_FORMAT(f.created_at, '%Y-%m-%d')", joins: "", tri: "groupe" },
  semaine:  { sql: "DATE_FORMAT(f.created_at - INTERVAL WEEKDAY(f.created_at) DAY, '%Y-%m-%d')", joins: "", tri: "groupe" },
  mois:     { sql: "DATE_FORMAT(f.created_at, '%Y-%m')", joins: "", tri: "groupe" },
  jour_de_semaine: { sql: "ELT(WEEKDAY(f.created_at) + 1, 'lundi','mardi','mercredi','jeudi','vendredi','samedi','dimanche')", joins: "", tri: "montant DESC" },
  heure:    { sql: "HOUR(f.created_at)", joins: "", tri: "groupe" },
  vendeur:  {
    sql: "IF(f.source = 'site_order' AND f.admin_id IS NULL, 'Site web', COALESCE(IF(f.vendeur_compte = 'staff', u.nom, NULL), au.nom, u.nom, 'Inconnu'))",
    joins: "LEFT JOIN admin_users au ON au.id = f.admin_id AND COALESCE(f.vendeur_compte, 'admin') = 'admin' LEFT JOIN utilisateurs u ON u.id = f.admin_id", tri: "montant DESC",
  },
  origine:  { sql: "IF(f.source = 'site_order', 'site web', 'boutique')", joins: "", tri: "montant DESC" },
} as const;

async function total(du: string, au: string) {
  const [[r]] = await db.query<mysql.RowDataPacket[]>(
    `SELECT COUNT(IF(f.retour_de IS NULL, 1, NULL)) AS ventes, COALESCE(SUM(f.total), 0) AS montant, COALESCE(-SUM(IF(f.retour_de IS NULL, 0, f.total)), 0) AS rendu
     FROM factures f WHERE ${VENTES_SQL}`, [du, au]
  );
  const nombre = Number(r.ventes), montant = Math.round(Number(r.montant));
  return { nombre_de_ventes: nombre, montant_fcfa: montant, dont_retours_deduits_fcfa: Math.round(Number(r.rendu)), panier_moyen_fcfa: nombre ? Math.round(montant / nombre) : 0 };
}

const ecart = (a: number, b: number) => ({ difference: a - b, evolution_pourcent: b > 0 ? Math.round(((a - b) / b) * 100) : null });

export const OUTILS: Outil[] = [
  {
    name: "total_des_ventes", titre: "Total des ventes",
    description: "Nombre de ventes, montant vendu et panier moyen d'une période, retours déduits.",
    input_schema: { type: "object", properties: PERIODE, required: ["du", "au"], additionalProperties: false },
    run: input => total(...periode(input)),
  },
  {
    name: "comparer_deux_periodes", titre: "Comparaison de deux périodes",
    description: "Compare les ventes de deux périodes. Donne les différences et les évolutions en % déjà calculées : à utiliser pour toute comparaison.",
    input_schema: {
      type: "object", properties: { ...PERIODE, avant_du: PERIODE.du, avant_au: PERIODE.au },
      required: ["du", "au", "avant_du", "avant_au"], additionalProperties: false,
    },
    run: async input => {
      const [periode_demandee, periode_avant] = await Promise.all([total(...periode(input)), total(...periode({ du: input.avant_du, au: input.avant_au }))]);
      return {
        periode_demandee, periode_avant,
        montant: ecart(periode_demandee.montant_fcfa, periode_avant.montant_fcfa),
        nombre_de_ventes: ecart(periode_demandee.nombre_de_ventes, periode_avant.nombre_de_ventes),
        panier_moyen: ecart(periode_demandee.panier_moyen_fcfa, periode_avant.panier_moyen_fcfa),
      };
    },
  },
  {
    name: "ventes_par_groupe", titre: "Ventes par groupe",
    description: "Ventes d'une période réparties par jour, semaine (son lundi), mois, jour de semaine, heure, vendeur, ou origine (boutique ou site web).",
    input_schema: {
      type: "object", properties: { ...PERIODE, par: { type: "string", enum: Object.keys(GROUPES) } }, required: ["du", "au", "par"], additionalProperties: false,
    },
    run: async input => {
      const groupe = GROUPES[choix(input.par, Object.keys(GROUPES) as (keyof typeof GROUPES)[])];
      const [rows] = await db.query<mysql.RowDataPacket[]>(
        `SELECT ${groupe.sql} AS groupe, COUNT(IF(f.retour_de IS NULL, 1, NULL)) AS ventes, SUM(f.total) AS montant
         FROM factures f ${groupe.joins} WHERE ${VENTES_SQL} GROUP BY groupe ORDER BY ${groupe.tri} LIMIT 100`, periode(input)
      );
      return rows.map(r => ({ groupe: r.groupe, nombre_de_ventes: Number(r.ventes), montant_fcfa: Math.round(Number(r.montant)) }));
    },
  },
  {
    name: "ventes_par_produit", titre: "Ventes par produit",
    description: "Produits ou catégories vendus sur une période, du plus au moins vendu ou l'inverse, avec quantité et montant (avant les remises faites sur toute la vente). « recherche » limite aux noms qui contiennent ce texte ; laisser vide pour tout.",
    input_schema: {
      type: "object",
      properties: {
        ...PERIODE, par: { type: "string", enum: ["produit", "categorie"] }, tri: { type: "string", enum: ["montant", "quantite"] },
        ordre: { type: "string", enum: ["plus_vendus", "moins_vendus"] }, recherche: { type: "string" }, limite: LIMITE,
      },
      required: ["du", "au", "par", "tri", "ordre", "recherche", "limite"], additionalProperties: false,
    },
    run: async input => {
      const nom = choix(input.par, ["produit", "categorie"]) === "produit" ? "COALESCE(p.nom, j.nom COLLATE utf8mb4_unicode_ci)" : "COALESCE(c.nom, 'Sans catégorie')";
      const tri = choix(input.tri, ["montant", "quantite"]), sens = choix(input.ordre, ["plus_vendus", "moins_vendus"]) === "plus_vendus" ? "DESC" : "ASC";
      const [rows] = await db.query<mysql.RowDataPacket[]>(
        `SELECT ${nom} AS nom, SUM(j.qty) AS quantite, SUM(j.total) AS montant
         FROM factures f JOIN ${LIGNES_SQL} LEFT JOIN produits p ON p.id = j.produit_id LEFT JOIN categories c ON c.id = p.categorie_id
         WHERE ${VENTES_SQL} AND ${nom} LIKE ? GROUP BY ${nom} HAVING quantite > 0 ORDER BY ${tri} ${sens}, nom LIMIT ?`,
        [...periode(input), like(input.recherche), limite(input.limite)]
      );
      return rows.map(r => ({ nom: String(r.nom).trim(), quantite: Number(r.quantite), montant_fcfa: Math.round(Number(r.montant)) }));
    },
  },
  {
    name: "stock_des_produits", titre: "Stock",
    description: "Stock actuel en boutique et au magasin, et prix de vente, des produits dont le nom contient « recherche » (vide pour tous). « etat » : tous, epuises (0 en boutique) ou bas (3 ou moins en boutique).",
    input_schema: {
      type: "object", properties: { recherche: { type: "string" }, etat: { type: "string", enum: ["tous", "epuises", "bas"] }, limite: LIMITE },
      required: ["recherche", "etat", "limite"], additionalProperties: false,
    },
    run: async input => {
      const having = { tous: "TRUE", epuises: "boutique <= 0", bas: "boutique <= 3" }[choix(input.etat, ["tous", "epuises", "bas"])];
      const [rows] = await db.query<mysql.RowDataPacket[]>(
        `SELECT p.nom, COALESCE(v.boutique, bs.quantite, 0) AS boutique, COALESCE(v.magasin, p.stock_magasin, 0) AS magasin,
                GREATEST(0, p.prix_unitaire - COALESCE(p.remise, 0)) AS prix, COUNT(*) OVER () AS trouves
         FROM produits p LEFT JOIN boutique_stock bs ON bs.produit_id = p.id
         LEFT JOIN (SELECT produit_id, SUM(stock_boutique) AS boutique, SUM(stock) AS magasin FROM product_variants GROUP BY produit_id) v ON v.produit_id = p.id
         WHERE p.actif = 1 AND p.entrepot_id IS NULL AND p.nom LIKE ? HAVING ${having} ORDER BY boutique, p.nom LIMIT ?`, [like(input.recherche), limite(input.limite)]
      );
      return {
        produits_trouves: Number(rows[0]?.trouves ?? 0),
        produits: rows.map(r => ({ nom: String(r.nom).trim(), en_boutique: Number(r.boutique), au_magasin: Number(r.magasin), prix_fcfa: Number(r.prix) })),
      };
    },
  },
  {
    name: "produits_a_commander", titre: "Produits à commander",
    description: "Produits bientôt épuisés au rythme des 90 derniers jours, avec les jours de stock restants et la quantité conseillée.",
    input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
    run: async () => {
      const { acheter, transferer } = await getPrevisions();
      const ligne = (p: typeof acheter[number]) => ({ nom: p.nom, jours_de_stock_restants: p.jours, quantite_conseillee: p.quantite });
      return { rythme_observe_sur_jours: HISTORY_DAYS, a_acheter: acheter.slice(0, LIMITE_MAX).map(ligne), a_transferer_du_magasin: transferer.slice(0, LIMITE_MAX).map(ligne) };
    },
  },
  {
    name: "ventes_a_credit", titre: "Ventes à crédit",
    description: "Ce que les clients doivent encore, au total. Les noms des clients ne sont pas disponibles.",
    input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
    run: async () => {
      const { creances, totaux } = await getCreances();
      return { ventes_non_soldees: creances.length, montant_du_fcfa: totaux.du };
    },
  },
  {
    name: "prevision_des_ventes", titre: "Prévision des ventes",
    description: "Ventes prévues à la fin du mois et sur les 30 prochains jours, avec une fourchette basse et haute. Les valeurs vides signifient que l'historique est trop court.",
    input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
    run: async () => {
      const p = await getPrevisionVentes();
      return { fin_du_mois_fcfa: p.mois, trente_prochains_jours_fcfa: p.trente, ecart_habituel_pourcent: p.ecart, mois_dernier_fcfa: p.mois_dernier };
    },
  },
];
