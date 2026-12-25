import type mysql from "mysql2/promise";
import { db } from "./db";
import { createFinanceEntry, generateVenteRef, invalidateVentesStats, syncBoutiqueClient } from "./admin-db";
import { CreanceError, inTransaction } from "./creances";
import { caisseOf } from "./caisse-acces";
import { ensureVentesSchema, type Actor } from "./ventes";
import { utiliserCoupon } from "./coupons";
import { lockSolde, trouverClientPoints, utiliserPoints } from "./fidelite";
import { lirePacksVendus } from "./packs";
import { repartirPack, type Pack, type PackDemande } from "./packs-regles";
import { utiliserDemande } from "./remises";
import { depassePlafond, prixVente, REMISE_MAX_POURCENT, type ModeVente } from "./ventes-regles";

// Creation of a shop sale. Prices and totals are worked out here, never taken from the
// browser. Invoice, stock, payments and cash register are saved together, or not at all.

export interface LigneDemandee {
  produit_id: number;
  variant_id: number | null;
  qty:        number;
  prix:       number; // price on the seller's screen, refused when it is out of date
}

export interface Paiement { mode: ModeVente; montant: number }

export interface VenteDemandee {
  /** Made by the browser once per sale: the same sale sent twice is saved once */
  cle:           string | null;
  client_nom:    string;
  client_tel:    string | null;
  livraison:     { adresse: string | null; contact: string | null; lien: string | null } | null;
  lignes:        LigneDemandee[];
  packs:         PackDemande[];
  remise:        number; // typed by the seller, without the coupon
  coupon_code:   string | null;
  points:        number; // loyalty points used
  total:         number; // total on the seller's screen
  paiements:     Paiement[];
  /** Expected mode when nothing is paid yet */
  mode:          ModeVente | null;
  date_echeance: string | null;
  note:          string | null;
  demande_id:    number | null; // agreement for a discount above the limit
  devis_id:      number | null; // proforma turned into this sale
  attente_id:    number | null; // held sale being resumed
  vendu_le:      Date | null;   // sale made offline and sent later
}

export interface VendeurActor extends Actor { admin: boolean }

interface LigneVente {
  produit_id: number;
  variant_id: number | null;
  nom:        string;
  reference:  string;
  qty:        number;
  prix:       number;
  normal:     number; // without the promotion
  catalogue:  number; // price of the day, promotion included
  externe:    boolean;
  cout:       number; // unit cost owed to the supplier of an external product
  pack:       Pack | null; // sold inside this pack
}

const key = (l: { produit_id: number; variant_id?: number | null }) => `${l.produit_id}_${l.variant_id ?? 0}`;

interface Unites { produit_id: number; variant_id: number | null; qty: number }

/** One entry per product, in a constant order. */
function regrouper<T extends Unites>(list: T[]): T[] {
  const merged = new Map<string, T>();
  for (const l of list) {
    const same = merged.get(key(l));
    merged.set(key(l), same ? { ...same, qty: same.qty + l.qty } : { ...l });
  }
  return [...merged.values()].sort((a, b) => a.produit_id - b.produit_id || (a.variant_id ?? 0) - (b.variant_id ?? 0));
}

/** Price of the day of every line. The stock rows stay locked, always in the same order. */
async function readLignes(
  conn: mysql.PoolConnection, demandees: LigneDemandee[], packs: PackDemande[], prixDevis: Map<string, number> | null
): Promise<LigneVente[]> {
  const vendus     = await lirePacksVendus(conn, packs);
  const simples    = regrouper(demandees);
  // The same product on two lines, or in a pack, must be checked against the stock as one
  const lignes     = regrouper<Unites>([
    ...simples.map(({ produit_id, variant_id, qty }) => ({ produit_id, variant_id, qty })),
    ...vendus.flatMap(({ pack, qty }) => pack.composants.map(c => ({ produit_id: c.produit_id, variant_id: c.variant_id, qty: c.qty * qty }))),
  ]);
  const variantIds = lignes.flatMap(l => l.variant_id ?? []).sort((a, b) => a - b);
  const produitIds = [...new Set(lignes.map(l => l.produit_id))];

  const [variants] = variantIds.length === 0 ? [[]] : await conn.query<mysql.RowDataPacket[]>(
    "SELECT id, produit_id, nom, prix, remise, reference_sku, stock_boutique FROM product_variants WHERE id IN (?) ORDER BY id FOR UPDATE", [variantIds]
  );
  const [stocks] = await conn.query<mysql.RowDataPacket[]>(
    "SELECT produit_id, quantite FROM boutique_stock WHERE produit_id IN (?) ORDER BY produit_id FOR UPDATE", [produitIds]
  );
  const [produits] = await conn.query<mysql.RowDataPacket[]>(
    "SELECT id, nom, reference, prix_unitaire, remise, entrepot_id, prix_entrepot FROM produits WHERE id IN (?)", [produitIds]
  );
  const produitById = new Map(produits.map(p => [Number(p.id), p]));
  const variantById = new Map(variants.map(v => [Number(v.id), v]));
  const stockById   = new Map(stocks.map(s => [Number(s.produit_id), Number(s.quantite)]));

  const articles = new Map(lignes.map(l => {
    const produit = produitById.get(l.produit_id);
    const variant = l.variant_id ? variantById.get(l.variant_id) : undefined;
    if (!produit || (l.variant_id && Number(variant?.produit_id) !== l.produit_id)) {
      throw new CreanceError("Un produit de cette vente n'existe plus. Retirez-le puis réessayez.", 409);
    }
    const nom       = variant ? `${produit.nom} — ${variant.nom}` : String(produit.nom);
    const externe   = !variant && produit.entrepot_id !== null;
    const normal    = Number(variant && Number(variant.prix) > 0 ? variant.prix : produit.prix_unitaire);
    // Same prices as the list of the sale screen (getStockBoutiqueList)
    const catalogue = prixVente({ prix_unitaire: normal, remise: (variant ?? produit).remise });
    const dispo = variant ? Number(variant.stock_boutique) : stockById.get(l.produit_id) ?? 0;
    if (!externe && dispo < l.qty) {
      throw new CreanceError(`Stock insuffisant pour « ${nom} » : ${Math.max(0, dispo)} disponible${dispo > 1 ? "s" : ""}, ${l.qty} demandé${l.qty > 1 ? "s" : ""}.`, 409);
    }
    return [key(l), {
      produit_id: l.produit_id, variant_id: l.variant_id, nom,
      reference:  String((variant && variant.reference_sku) || produit.reference || ""),
      normal, catalogue, externe,
      cout: produit.entrepot_id !== null ? Number(produit.prix_entrepot ?? 0) : 0,
    }] as const;
  }));

  return [
    ...simples.map((l): LigneVente => {
      const article = articles.get(key(l))!;
      const prix    = prixDevis?.get(key(l)) ?? article.catalogue;
      if (Math.abs(prix - l.prix) > 0.01) {
        throw new CreanceError(`Le prix de « ${article.nom} » a changé. Retirez l'article, puis ajoutez-le de nouveau.`, 409);
      }
      return { ...article, qty: l.qty, prix, pack: null };
    }),
    // The price of a pack was decided by the shop: it is the price of the day of its lines, not a discount of the seller
    ...vendus.flatMap(({ pack, qty }) =>
      repartirPack(pack.prix, pack.composants.map(c => ({ ...articles.get(key(c))!, qty: c.qty, valeur: articles.get(key(c))!.catalogue })), qty)
        .map(({ composant: { valeur: _valeur, ...article }, prix, qty: unites }): LigneVente => ({ ...article, qty: unites, prix, catalogue: prix, pack }))),
  ];
}

/** Prices agreed in a proforma. Locks it, so that it is turned into a sale only once. */
async function readDevis(conn: mysql.PoolConnection, id: number): Promise<Map<string, number>> {
  const [[devis]] = await conn.execute<mysql.RowDataPacket[]>("SELECT items, facture_id FROM devis WHERE id = ? FOR UPDATE", [id]);
  if (!devis) throw new CreanceError("Ce proforma n'existe plus.", 409);
  if (devis.facture_id) throw new CreanceError("Ce proforma a déjà été transformé en vente.", 409);
  const items: { produit_id?: number; variant_id?: number; prix?: number }[] =
    typeof devis.items === "string" ? JSON.parse(devis.items) : devis.items ?? [];
  return new Map(items.filter(i => i.produit_id).map(i => [key({ produit_id: Number(i.produit_id), variant_id: i.variant_id }), Number(i.prix)]));
}

async function takeStock(conn: mysql.PoolConnection, lignes: LigneVente[], reference: string, actor: Actor): Promise<void> {
  for (const l of lignes) {
    if (l.variant_id) {
      await conn.execute("UPDATE product_variants SET stock_boutique = stock_boutique - ? WHERE id = ?", [l.qty, l.variant_id]);
    } else if (!l.externe) {
      await conn.execute("UPDATE boutique_stock SET quantite = quantite - ?, updated_at = NOW() WHERE produit_id = ?", [l.qty, l.produit_id]);
      await conn.execute(
        "UPDATE produits p JOIN boutique_stock bs ON bs.produit_id = p.id SET p.stock_boutique = bs.quantite WHERE p.id = ?", [l.produit_id]
      );
    }
    await conn.execute(
      "INSERT INTO boutique_mouvements (produit_id, type, quantite, motif, ref_commande, admin_id) VALUES (?, 'sortie', ?, 'Vente', ?, ?)",
      [l.produit_id, l.qty, reference, actor.id]
    );
  }
}

/** Inserts an invoice under a new reference; references are random, so one may already exist. */
export async function insertFacture(
  conn: mysql.PoolConnection, prefix: string, columns: Record<string, string | number | Date | null>
): Promise<{ id: number; reference: string }> {
  const names = Object.keys(columns);
  for (let attempt = 1; ; attempt++) {
    const reference = generateVenteRef(prefix);
    try {
      const [result] = await conn.execute<mysql.ResultSetHeader>(
        `INSERT INTO factures (reference, ${names.join(", ")}) VALUES (?${", ?".repeat(names.length)})`,
        [reference, ...Object.values(columns)]
      );
      return { id: result.insertId, reference };
    } catch (err) {
      const { code, message } = err as { code?: string; message?: string };
      if (code !== "ER_DUP_ENTRY" || message?.includes("uq_fac_cle") || attempt >= 5) throw err;
    }
  }
}

/** Saves the sale inside a transaction already open (see also the exchanges in retours.ts). */
export async function insertVente(
  conn: mysql.PoolConnection, data: VenteDemandee, actor: VendeurActor, clientPoints: number | null = null
): Promise<{ id: number; reference: string; total: number }> {
  // First, before anything else is read: see lockSolde
  const soldePoints = clientPoints ? await lockSolde(conn, clientPoints) : 0;
  if (data.attente_id) {
    const [held] = await conn.execute<mysql.ResultSetHeader>("DELETE FROM ventes_attente WHERE id = ?", [data.attente_id]);
    if (held.affectedRows === 0) throw new CreanceError("Cette vente en attente a déjà été enregistrée ou supprimée.", 409);
  }
  const lignes    = await readLignes(conn, data.lignes, data.packs, data.devis_id ? await readDevis(conn, data.devis_id) : null);
  const sousTotal = lignes.reduce((s, l) => s + l.prix * l.qty, 0);
  const catalogue = lignes.reduce((s, l) => s + l.catalogue * l.qty, 0);
  if (data.remise > sousTotal) throw new CreanceError("La remise dépasse le sous-total.");
  const coupon = data.coupon_code
    ? await utiliserCoupon(conn, data.coupon_code, { sousTotal, remise: data.remise, articleReduit: lignes.some(l => l.prix < l.normal) }) : null;
  const avantPoints   = sousTotal - data.remise - (coupon?.montant ?? 0);
  const pointsMontant = data.points > 0 ? utiliserPoints(data.points, soldePoints, avantPoints) : 0;
  const total         = avantPoints - pointsMontant;
  if (Math.abs(total - data.total) > 0.01) {
    throw new CreanceError("Le total a changé. Vérifiez les articles, puis recommencez.", 409);
  }

  // A proforma below the prices of the day is a discount too. Promotions, coupons and points are not: the shop decided them.
  const reduction = Math.max(data.remise, catalogue - (sousTotal - data.remise));
  if (!actor.admin && depassePlafond(reduction, catalogue) && !data.demande_id) {
    throw new CreanceError(`Remise de plus de ${REMISE_MAX_POURCENT} % : demandez l'accord d'un responsable.`, 403);
  }

  const paye = data.paiements.reduce((s, p) => s + p.montant, 0);
  if (paye - total > 0.01) throw new CreanceError("Le montant payé dépasse le total de la vente.");
  const solde  = total - paye < 0.01;
  const statut = solde ? "paye_total" : paye > 0 ? "acompte" : "non_paye";
  if (!solde && !data.date_echeance) throw new CreanceError("Choisissez une date d'échéance.");
  const modes = new Set(data.paiements.map(p => p.mode));

  const client = data.client_nom.trim().toUpperCase();
  const { id, reference } = await insertFacture(conn, "VT", {
    client_nom:        client,
    client_tel:        data.client_tel,
    items:             JSON.stringify(lignes.map(l => ({
      produit_id: l.produit_id, nom: l.nom, reference: l.reference, qty: l.qty, prix: l.prix, total: l.prix * l.qty,
      ...(l.variant_id ? { variant_id: l.variant_id } : {}),
      ...(l.prix < l.normal ? { prix_normal: l.normal } : {}),
      ...(l.pack ? { pack_id: l.pack.id, pack: l.pack.nom } : {}),
    }))),
    sous_total:        sousTotal,
    // Everything taken off, so that subtotal - discount = total everywhere; the coupon and the points are shares of it
    remise:            sousTotal - total,
    coupon_code:       coupon?.code ?? null,
    coupon_montant:    coupon?.montant ?? null,
    points_utilises:   data.points || null,
    points_montant:    pointsMontant || null,
    total,
    avec_livraison:    data.livraison ? 1 : 0,
    adresse_livraison: data.livraison?.adresse ?? null,
    contact_livraison: data.livraison?.contact ?? null,
    lien_localisation: data.livraison?.lien ?? null,
    mode_paiement:     modes.size > 1 ? "mixte" : data.paiements[0]?.mode ?? data.mode,
    statut_paiement:   statut,
    montant_acompte:   statut === "acompte" ? paye : null,
    date_echeance:     solde ? null : data.date_echeance,
    statut:            "valide",
    note:              data.note,
    admin_id:          actor.id,
    vendeur_compte:    actor.compte ?? null,
    cle_unique:        data.cle,
    vendu_le:          data.vendu_le,
  });

  await takeStock(conn, lignes, reference, actor);

  if (data.livraison) {
    await conn.execute(
      `INSERT INTO livraisons_ventes (reference, facture_id, client_nom, client_tel, adresse, contact_livraison, lien_localisation, statut)
       VALUES (?,?,?,?,?,?,?,'en_attente')`,
      [generateVenteRef("LV"), id, client, data.client_tel, data.livraison.adresse, data.livraison.contact, data.livraison.lien]
    );
  }

  // The supplier's share of external products never enters the cash register.
  // For a delivery, the register is fed once delivered (see settleDelivery).
  const cout = lignes.reduce((s, l) => s + l.cout * l.qty, 0);
  let coutRestant = cout;
  for (const p of data.paiements) {
    await conn.execute(
      "INSERT INTO facture_paiements (facture_id, montant, mode_paiement, admin_id, admin_nom) VALUES (?,?,?,?,?)", [id, p.montant, p.mode, actor.id, actor.nom]
    );
    if (data.livraison) continue;
    const deduit = Math.min(coutRestant, p.montant);
    coutRestant -= deduit;
    if (p.montant - deduit <= 0) continue;
    await createFinanceEntry({
      type:          "vente",
      mode_paiement: p.mode,
      categorie:     "Vente boutique",
      description:   `Vente ${reference} – ${client}${deduit > 0 ? ` (marge nette, coût entrepôt ${deduit} FCFA déduit)` : ""}`,
      montant:       p.montant - deduit,
      date_entree:   new Date().toISOString().slice(0, 10),
      admin_id:      actor.id ?? undefined,
      admin_nom:     actor.nom,
      facture_id:    id,
      caisse_id:     caisseOf(actor),
    }, conn);
  }

  if (data.demande_id) await utiliserDemande(conn, data.demande_id, { facture_id: id, vendeur: actor, reduction, catalogue });
  if (data.devis_id) await conn.execute("UPDATE devis SET statut = 'accepte', facture_id = ? WHERE id = ?", [id, data.devis_id]);
  return { id, reference, total };
}

export async function findByCle(cle: string | null): Promise<{ id: number; reference: string } | null> {
  if (!cle) return null;
  const [[row]] = await db.execute<mysql.RowDataPacket[]>("SELECT id, reference FROM factures WHERE cle_unique = ?", [cle]);
  return row ? { id: Number(row.id), reference: String(row.reference) } : null;
}

/** Runs `save` unless `cle` is already saved, even when both requests arrive together. */
export async function onlyOnce<T extends { id: number; reference: string }>(
  cle: string | null, save: (conn: mysql.PoolConnection) => Promise<T>
): Promise<{ id: number; reference: string; nouvelle: T | null }> {
  await ensureVentesSchema();
  for (let attempt = 1; ; attempt++) {
    const existing = await findByCle(cle);
    if (existing) return { ...existing, nouvelle: null };
    try {
      const saved = await inTransaction(save);
      invalidateVentesStats();
      return { id: saved.id, reference: saved.reference, nouvelle: saved };
    } catch (err) {
      // The first request may have won meanwhile, whatever the error of this one (held sale gone, stock taken…)
      const winner = await findByCle(cle);
      if (winner) return { ...winner, nouvelle: null };
      if ((err as { code?: string }).code !== "ER_LOCK_DEADLOCK" || attempt >= 3) throw err;
    }
  }
}

/**
 * The answer to a first attempt was lost, then the seller changed the sale and sent it again:
 * say so instead of answering that the changed version is saved.
 */
async function refuseIfChanged(saved: { id: number; reference: string }, data: VenteDemandee): Promise<void> {
  const [[row]] = await db.execute<mysql.RowDataPacket[]>("SELECT client_nom, total, items FROM factures WHERE id = ?", [saved.id]);
  const items: Unites[] = typeof row.items === "string" ? JSON.parse(row.items) : row.items;
  const count = (list: Unites[]) => {
    const qty = new Map<string, number>();
    for (const l of list) qty.set(key(l), (qty.get(key(l)) ?? 0) + l.qty);
    return [...qty].sort().join();
  };
  const envoyes = [...data.lignes, ...data.packs.flatMap(p => p.composants.map(c => ({ ...c, qty: c.qty * p.qty })))];
  if (Number(row.total) !== data.total || row.client_nom !== data.client_nom.trim().toUpperCase() || count(items) !== count(envoyes)) {
    throw new CreanceError(`Une première version de cette vente est déjà enregistrée (${saved.reference}). Vérifiez-la dans Ventes.`, 409);
  }
}

export async function creerVente(data: VenteDemandee, actor: VendeurActor) {
  const clientPoints = data.points > 0 ? await trouverClientPoints(data.client_tel) : null;
  const result = await onlyOnce(data.cle, conn => insertVente(conn, data, actor, clientPoints));
  if (!result.nouvelle) await refuseIfChanged(result, data);
  if (result.nouvelle && data.client_tel) {
    await syncBoutiqueClient(data.client_nom.trim().toUpperCase(), data.client_tel).catch(err => console.error("[ventes] client sync", err));
  }
  return result;
}

/** Best sellers of the last 90 days, for the shortcuts of the sale page. */
export async function getFavoris(limit = 12): Promise<{ produit_id: number; variant_id: number | null }[]> {
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT j.produit_id, j.variant_id, SUM(j.qty) AS vendus
     FROM factures f, JSON_TABLE(f.items, '$[*]' COLUMNS (
       produit_id INT PATH '$.produit_id', variant_id INT PATH '$.variant_id', qty INT PATH '$.qty'
     )) AS j
     WHERE f.statut <> 'annule' AND f.created_at >= NOW() - INTERVAL 90 DAY AND j.produit_id > 0
     GROUP BY j.produit_id, j.variant_id HAVING vendus > 0
     ORDER BY vendus DESC, j.produit_id LIMIT ${Number(limit)}`
  );
  return rows.map(r => ({ produit_id: Number(r.produit_id), variant_id: r.variant_id ? Number(r.variant_id) : null }));
}
