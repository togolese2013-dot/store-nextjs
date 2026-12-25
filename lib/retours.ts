import type mysql from "mysql2/promise";
import { db } from "./db";
import { caisseOf } from "./caisse-acces";
import { createFinanceEntry } from "./admin-db";
import { CreanceError, keepOlderDeposit } from "./creances";
import { ensureVentesSchema, listCashEntries, readVente, refuseSiteOrder, restoreStock, sumCash } from "./ventes";
import { insertFacture, insertVente, onlyOnce, type VendeurActor, type VenteDemandee } from "./vente-creation";
import type { ModeVente } from "./ventes-regles";

// Return of some articles of a sale. It is saved as a negative invoice (source = 'retour')
// dated today: every report nets it out by itself, and past days never change.
// The value first lowers what the client still owes; only the rest is given back.

export type Etat = "revendable" | "abime";
export interface LigneRetour { ligne: number; qty: number; etat: Etat } // ligne: position in the sale

export interface RetourPreview {
  lignes: { ligne: number; nom: string; vendu: number; restant: number; valeurs: number[] }[]; // valeurs[n]: worth of n units
  reste:  number; // still owed on the sale
}

interface Item { produit_id?: number; variant_id?: number; nom?: string; reference?: string; qty?: number; prix?: number; total?: number }

const parse = <T>(raw: unknown): T[] => {
  const items = typeof raw === "string" ? JSON.parse(raw) : raw;
  return Array.isArray(items) ? items : [];
};

function check(vente: mysql.RowDataPacket): void {
  refuseSiteOrder(vente);
  if (vente.statut === "annule")    throw new CreanceError("Cette vente est annulée.", 409);
  if (vente.statut === "brouillon") throw new CreanceError("Cette vente est encore un brouillon.", 409);
}

/** What can still come back, worth what the client really paid: the discount is shared out. */
async function readRetournable(conn: mysql.PoolConnection, vente: mysql.RowDataPacket) {
  const [retours] = await conn.execute<mysql.RowDataPacket[]>("SELECT id, items, points_utilises FROM factures WHERE retour_de = ?", [vente.id]);
  const dejaRendu = new Map<number, number>();
  for (const r of retours) {
    for (const i of parse<{ ligne: number; qty: number }>(r.items)) dejaRendu.set(i.ligne, (dejaRendu.get(i.ligne) ?? 0) - i.qty);
  }
  const items = parse<Item>(vente.items);
  const bruts = items.map(i => Number(i.total ?? Number(i.prix ?? 0) * Number(i.qty ?? 0)));
  const brut  = bruts.reduce((s, n) => s + n, 0);
  const total = Number(vente.total);

  // Whole francs, whose sum is exactly the total of the sale
  let cumul = 0, attribue = 0;
  const lignes = items.map((item, ligne) => {
    cumul += bruts[ligne];
    const net = (brut > 0 ? Math.round((total * cumul) / brut) : 0) - attribue;
    attribue += net;
    const vendu = Number(item.qty ?? 0), rendu = dejaRendu.get(ligne) ?? 0;
    const upTo  = (n: number) => (vendu > 0 ? Math.round((net * n) / vendu) : 0);
    return { ligne, item, vendu, restant: Math.max(0, vendu - rendu), valeur: (n: number) => upTo(rendu + n) - upTo(rendu) };
  });

  // Points used on the sale go back in proportion of the articles given back
  const pointsDejaRendus = -retours.reduce((s, r) => s + Number(r.points_utilises ?? 0), 0);
  const pointsARendre = (rendus: Map<number, number>) => {
    const valeur = lignes.reduce((s, l) => s + (l.vendu > 0 ? (bruts[l.ligne] * (l.vendu - l.restant + (rendus.get(l.ligne) ?? 0))) / l.vendu : 0), 0);
    return brut > 0 ? Math.round((Number(vente.points_utilises ?? 0) * valeur) / brut) - pointsDejaRendus : 0;
  };
  return { lignes, retourIds: retours.map(r => Number(r.id)), reste: Math.max(0, total - Number(vente.paye)), pointsARendre };
}

export async function previewRetour(id: number): Promise<RetourPreview> {
  await ensureVentesSchema();
  const conn = await db.getConnection();
  try {
    const vente = await readVente(conn, id, false);
    check(vente);
    const { lignes, reste } = await readRetournable(conn, vente);
    return {
      reste,
      lignes: lignes.map(l => ({
        ligne: l.ligne, nom: l.item.nom ?? "Produit", vendu: l.vendu, restant: l.restant,
        valeurs: Array.from({ length: l.restant + 1 }, (_, n) => l.valeur(n)),
      })),
    };
  } finally {
    conn.release();
  }
}

/**
 * Supplier's share kept out of the cash register when the sale was paid, for the external
 * products now given back in good condition: they return to the supplier, so does their cost.
 */
async function externalShare(
  conn: mysql.PoolConnection, vente: mysql.RowDataPacket, retourIds: number[], rendus: { produit_id: number; qty: number }[]
): Promise<number> {
  if (rendus.length === 0) return 0;
  const [couts] = await conn.query<mysql.RowDataPacket[]>(
    "SELECT id, prix_entrepot FROM produits WHERE entrepot_id IS NOT NULL AND prix_entrepot > 0 AND id IN (?)", [rendus.map(r => r.produit_id)]
  );
  if (couts.length === 0) return 0;
  const cout = rendus.reduce((s, r) => s + Number(couts.find(c => Number(c.id) === r.produit_id)?.prix_entrepot ?? 0) * r.qty, 0);
  // Money received (given back) that never went through the register
  const ids = [Number(vente.id), ...retourIds];
  const [[argent]] = await conn.query<mysql.RowDataPacket[]>(
    "SELECT COALESCE(SUM(montant), 0) AS total FROM facture_paiements WHERE facture_id IN (?) AND COALESCE(mode_paiement, '') <> 'retour'", [ids]
  );
  const [[caisse]] = await conn.query<mysql.RowDataPacket[]>(
    "SELECT COALESCE(SUM(montant), 0) AS total FROM finance_entries WHERE facture_id IN (?)", [ids]
  );
  // Sales older than finance_entries.facture_id are found by their reference
  const anciennes = sumCash((await listCashEntries(conn, vente)));
  const [[liees]] = await conn.execute<mysql.RowDataPacket[]>(
    "SELECT COALESCE(SUM(montant), 0) AS total FROM finance_entries WHERE facture_id = ?", [vente.id]
  );
  const horsCaisse = Number(argent.total) - (Number(caisse.total) - Number(liees.total) + anciennes);
  return Math.min(cout, Math.max(0, horsCaisse));
}

export interface RetourData {
  cle:     string | null;
  lignes:  LigneRetour[];
  mode:    ModeVente;
  motif:   string | null;
  /** Articles taken instead. The refund pays for them, the client adds the difference. */
  echange: Pick<VenteDemandee, "lignes" | "remise" | "coupon_code" | "total" | "demande_id"> | null;
}

export interface RetourResult { id: number; reference: string; valeur: number; dette: number; rembourse: number; echange_id: number | null }

async function insertRetour(conn: mysql.PoolConnection, venteId: number, data: RetourData, actor: VendeurActor): Promise<RetourResult> {
  const vente = await readVente(conn, venteId, true);
  check(vente);
  if (Number(vente.avec_livraison) === 1) {
    const [enCours] = await conn.execute<mysql.RowDataPacket[]>(
      "SELECT id FROM livraisons_ventes WHERE facture_id = ? AND statut <> 'livre' LIMIT 1", [venteId]
    );
    if (enCours.length > 0) throw new CreanceError("Cette vente n'est pas encore livrée : annulez-la ou confirmez la livraison.", 409);
  }

  const { lignes, retourIds, reste, pointsARendre } = await readRetournable(conn, vente);
  // The same article may come back partly damaged: units are counted together
  const compteur = new Map<number, number>();
  const rendues  = data.lignes.map(({ ligne, qty, etat }) => {
    const source = lignes[ligne];
    const deja   = compteur.get(ligne) ?? 0;
    if (!source || deja + qty > source.restant) {
      throw new CreanceError("Cette quantité a déjà été rendue. Rechargez la page.", 409);
    }
    compteur.set(ligne, deja + qty);
    return { ligne, qty, etat, item: source.item, valeur: source.valeur(deja + qty) - source.valeur(deja) };
  });
  const valeur    = rendues.reduce((s, r) => s + r.valeur, 0);
  const dette     = Math.min(valeur, reste);
  const rembourse = valeur - dette;

  const { id, reference } = await insertFacture(conn, "RT", {
    client_nom:      vente.client_nom,
    client_tel:      vente.client_tel,
    items:           JSON.stringify(rendues.map(r => ({
      ligne: r.ligne, produit_id: r.item.produit_id, nom: r.item.nom ?? "Produit", reference: r.item.reference ?? "",
      qty: -r.qty, prix: Math.round(r.valeur / r.qty), total: -r.valeur, etat: r.etat,
      ...(r.item.variant_id ? { variant_id: r.item.variant_id } : {}),
    }))),
    sous_total:      -valeur,
    remise:          0,
    points_utilises: -pointsARendre(compteur) || null,
    total:           -valeur,
    mode_paiement:   rembourse > 0 ? data.mode : null,
    statut_paiement: "paye_total",
    statut:          "valide",
    note:            [data.motif, `Retour fait par ${actor.nom}`].filter(Boolean).join("\n"),
    // The seller of the sale: the goal of the month goes down with the return
    admin_id:        vente.admin_id,
    vendeur_compte:  vente.vendeur_compte,
    source:          "retour",
    retour_de:       venteId,
    cle_unique:      data.cle,
  });

  const revendables = rendues.filter(r => r.etat === "revendable" && r.item.produit_id);
  await restoreStock(conn, {
    reference, items: revendables.map(r => ({ produit_id: r.item.produit_id, variant_id: r.item.variant_id, nom: r.item.nom, qty: r.qty })),
  }, actor, "Retour client");

  if (dette > 0) {
    await keepOlderDeposit(conn, vente);
    await conn.execute(
      "INSERT INTO facture_paiements (facture_id, montant, mode_paiement, admin_id, admin_nom) VALUES (?,?,'retour',?,?)", [venteId, dette, actor.id, actor.nom]
    );
    if (reste - dette < 0.01) {
      await conn.execute("UPDATE factures SET statut = 'paye', statut_paiement = 'paye_total', montant_acompte = NULL WHERE id = ?", [venteId]);
    } else {
      await conn.execute(
        "UPDATE factures SET statut_paiement = 'acompte', montant_acompte = ? WHERE id = ?", [Number(vente.paye) + dette, venteId]
      );
    }
  }

  if (rembourse > 0) {
    const part = await externalShare(conn, vente, retourIds,
      revendables.filter(r => !r.item.variant_id).map(r => ({ produit_id: Number(r.item.produit_id), qty: r.qty })));
    await conn.execute(
      "INSERT INTO facture_paiements (facture_id, montant, mode_paiement, admin_id, admin_nom) VALUES (?,?,?,?,?)", [id, -rembourse, data.mode, actor.id, actor.nom]
    );
    const sortie = rembourse - Math.min(part, rembourse);
    if (sortie > 0) {
      await createFinanceEntry({
        type:          "vente",
        mode_paiement: data.mode,
        categorie:     "Retour client",
        description:   `Retour ${reference} de la vente ${vente.reference} – ${vente.client_nom}`,
        montant:       -sortie,
        date_entree:   new Date().toISOString().slice(0, 10),
        admin_id:      actor.id ?? undefined,
        admin_nom:     actor.nom,
        facture_id:    id,
        caisse_id:     caisseOf(actor),
      }, conn);
    }
  }

  let echangeId: number | null = null;
  if (data.echange) {
    const vendu = await insertVente(conn, {
      ...data.echange, packs: [], points: 0,
      cle: null, client_nom: vente.client_nom, client_tel: vente.client_tel, livraison: null,
      paiements: data.echange.total > 0 ? [{ mode: data.mode, montant: data.echange.total }] : [],
      mode: data.mode, date_echeance: null, note: `Échange, retour ${reference}`, devis_id: null, attente_id: null, vendu_le: null,
    }, actor);
    echangeId = vendu.id;
  }
  return { id, reference, valeur, dette, rembourse, echange_id: echangeId };
}

export async function creerRetour(venteId: number, data: RetourData, actor: VendeurActor) {
  return onlyOnce(data.cle, conn => insertRetour(conn, venteId, data, actor));
}
