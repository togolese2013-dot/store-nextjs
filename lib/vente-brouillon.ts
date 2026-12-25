import type { BoutiqueStockItem } from "./admin-db";
import { refusPoints, valeurPoints } from "./clients-regles";
import { cleComposant, repartirPack, type PackArticle } from "./packs-regles";
import { montantCoupon, prixVente, refusCoupon, type CouponRegle, type ModeVente } from "./ventes-regles";

// State of the sale page. Also what is kept for a held sale or a sale made offline, so that
// it comes back exactly as it was.

export interface VenteArticle {
  produit_id:   number;
  variant_id?:  number;
  variant_nom?: string;
  nom:          string;
  reference:    string;
  prix:         number;
  normal:       number; // without the promotion
  catalogue:    number; // price of the day, promotion included; differs from `prix` only for a proforma
  stock:        number;
  qty:          number;
  pack?:        PackArticle; // several products sold at one price
}

export interface PaiementSaisi { mode: ModeVente; montant: string }

export interface VenteForm {
  clientNom:        string;
  clientTel:        string;
  nouveauClient:    boolean;
  avecLivraison:    boolean;
  adresseLivraison: string;
  contactLivraison: string;
  lienLocalisation: string;
  statutPaiement:   "paye_total" | "acompte" | "non_paye";
  paiements:        PaiementSaisi[]; // never empty; amounts are left blank when there is only one
  dateEcheance:     string;
  remise:           string;
  coupon:           CouponRegle | null;
  points:           string; // loyalty points used
  motifRemise:      string;
  note:             string;
}

export interface Brouillon { form: VenteForm; items: VenteArticle[]; devis_id: number | null }

export const FORM_VIDE: VenteForm = {
  clientNom: "", clientTel: "", nouveauClient: false,
  avecLivraison: false, adresseLivraison: "", contactLivraison: "", lienLocalisation: "",
  statutPaiement: "paye_total", paiements: [{ mode: "especes", montant: "" }], dateEcheance: "",
  remise: "", coupon: null, points: "", motifRemise: "", note: "",
};

export const articleKey = (p: { produit_id: number; variant_id?: number; pack?: { id: number } }) => (p.pack ? `pack_${p.pack.id}` : cleComposant(p));

/** Products taken from the stock, those of the packs included, by articleKey. */
export function unitesVendues(items: Pick<VenteArticle, "produit_id" | "variant_id" | "pack" | "qty">[]): Map<string, number> {
  const unites = new Map<string, number>();
  const add = (key: string, qty: number) => unites.set(key, (unites.get(key) ?? 0) + qty);
  for (const i of items) {
    if (i.pack) for (const c of i.pack.composants) add(cleComposant(c), c.qty * i.qty);
    else add(articleKey(i), i.qty);
  }
  return unites;
}

/** Stock left once `items` are sold. */
export function retirerDuStock(stock: BoutiqueStockItem[], items: Parameters<typeof unitesVendues>[0]): BoutiqueStockItem[] {
  const vendus = unitesVendues(items);
  return stock.map(p => (p.externe ? p : { ...p, quantite: p.quantite - (vendus.get(articleKey(p)) ?? 0) }));
}

/** The same product alone and in a pack may be more than what is left: says which one, or "". */
export function stockDepasse(items: VenteArticle[], stock: BoutiqueStockItem[]): string {
  const manque = retirerDuStock(stock, items).find(p => !p.externe && p.quantite < 0);
  const dispo  = manque && stock.find(p => articleKey(p) === articleKey(manque))?.quantite;
  return manque ? `Stock insuffisant pour « ${manque.nom}${manque.variant_nom ? ` — ${manque.variant_nom}` : ""} » : ${dispo} disponible${Number(dispo) > 1 ? "s" : ""}, packs compris.` : "";
}

/** Lines of the receipt: a pack is told product by product, exactly as the server saves it. */
export function lignesVente(items: VenteArticle[]) {
  const ligne = (l: { nom: string; reference: string; qty: number; prix: number; normal: number }, pack?: string) => ({
    nom: l.nom, reference: l.reference, qty: l.qty, prix: l.prix, total: l.prix * l.qty,
    ...(l.prix < l.normal ? { prix_normal: l.normal } : {}), ...(pack ? { pack } : {}),
  });
  return items.flatMap(i => i.pack
    ? repartirPack(i.prix, i.pack.composants, i.qty).map(({ composant, prix, qty }) => ligne({ ...composant, prix, qty }, i.nom))
    : [ligne(i)]);
}

/** Sale confirmations and reminders need a full 8-digit number. */
export const hasFullPhone = (tel: string | null) => (tel ?? "").replace(/\D/g, "").length >= 8;

/** Same number whatever the way it is typed: "98000000" and "+228 98 00 00 00". Same rule as phoneKey on the server. */
export const samePhone = (a: string | null, b: string | null) =>
  hasFullPhone(a) && hasFullPhone(b) && a!.replace(/\D/g, "").slice(-8) === b!.replace(/\D/g, "").slice(-8);

export const toArticle = (p: BoutiqueStockItem): VenteArticle => ({
  produit_id: p.produit_id, variant_id: p.variant_id ?? undefined, variant_nom: p.variant_nom ?? undefined, nom: p.nom, reference: p.reference,
  prix: prixVente(p), catalogue: prixVente(p), normal: Number(p.prix_unitaire), stock: p.quantite, qty: 1, ...(p.pack ? { pack: p.pack } : {}),
});

export function ajouterArticle(items: VenteArticle[], p: BoutiqueStockItem): VenteArticle[] {
  const key = articleKey(p);
  return items.some(i => articleKey(i) === key)
    ? items.map(i => articleKey(i) === key ? { ...i, qty: Math.min(i.stock, i.qty + 1) } : i)
    : [...items, toArticle(p)];
}

/** Product of a scanned label ("reference" or "reference#variant"), or typed reference. */
export function trouverProduit(stock: BoutiqueStockItem[], code: string): BoutiqueStockItem | null {
  const [reference, variant] = code.trim().toLowerCase().split("#");
  const found = stock.filter(p => variant ? p.variant_id === Number(variant) : p.reference.toLowerCase() === reference);
  return found.length === 1 ? found[0] : null;
}

/** Gives today's stock and prices to a sale prepared earlier. The prices of a proforma are kept. */
export function actualiser(brouillon: Brouillon, stock: BoutiqueStockItem[]): { items: VenteArticle[]; avis: string[] } {
  const avis: string[] = [];
  const items = brouillon.items.flatMap(i => {
    const p = stock.find(s => articleKey(s) === articleKey(i));
    if (!p) { avis.push(`${i.nom || "Un article"} : absent du stock, retiré.`); return []; }
    const prix = brouillon.devis_id ? i.prix : prixVente(p);
    if (p.quantite < i.qty) avis.push(`${p.nom} : ${p.quantite} en stock au lieu de ${i.qty}.`);
    if (prix !== i.prix)    avis.push(`${p.nom} : le prix a changé.`);
    return [{ ...toArticle(p), prix, qty: Math.min(i.qty, p.quantite) }];
  });
  return { items, avis };
}

/** `soldePoints`: points of the client, null while unknown. */
export function calculer({ form, items }: Pick<Brouillon, "form" | "items">, soldePoints: number | null = null) {
  const sousTotal = items.reduce((s, i) => s + i.prix * i.qty, 0);
  const catalogue = items.reduce((s, i) => s + i.catalogue * i.qty, 0);
  const remise    = Math.max(0, Number(form.remise) || 0);
  const net       = Math.max(0, sousTotal - remise);
  // Same rules as the server (utiliserCoupon)
  const refus     = form.coupon ? refusCoupon(form.coupon, sousTotal, items.some(i => i.prix < i.normal)) : "";
  const coupon    = form.coupon && !refus ? Math.min(net, montantCoupon(form.coupon, sousTotal)) : 0;
  const points    = Math.max(0, Math.floor(Number(form.points) || 0));
  const avantPoints   = net - coupon;
  const refusDesPoints = refusPoints(points, soldePoints ?? 0, avantPoints);
  const pointsMontant = refusDesPoints ? 0 : valeurPoints(points);
  const total     = avantPoints - pointsMontant;
  // A single payment of a paid sale is the total: nothing to type
  const paiements = form.statutPaiement === "non_paye" ? []
    : form.statutPaiement === "paye_total" && form.paiements.length === 1 ? [{ mode: form.paiements[0].mode, montant: total }]
    : form.paiements.map(p => ({ mode: p.mode, montant: Number(p.montant) || 0 }));
  const paye = paiements.reduce((s, p) => s + p.montant, 0);
  return {
    sousTotal, catalogue, remise, coupon, refusCoupon: refus, points, avantPoints, pointsMontant, refusPoints: refusDesPoints, total, paye,
    economie:  items.reduce((s, i) => s + Math.max(0, i.normal - i.prix) * i.qty, 0) + remise + coupon + pointsMontant,
    paiements: paiements.filter(p => p.montant > 0),
    articles:  items.reduce((s, i) => s + i.qty, 0),
    reste:     total - paye,
    credit:    form.statutPaiement !== "paye_total",
    reduction: Math.max(remise, catalogue - net), // what the discount limit applies to: neither promotions, coupons nor points
  };
}
