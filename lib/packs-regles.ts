import type { BoutiqueStockItem } from "./admin-db";
import { prixVente } from "./ventes-regles";

// Packs: several products sold together at one price, in the shop only. A pack sold becomes
// ordinary lines, one per product, so that stock, returns and statistics need nothing special.
// Shared by the screens and the API.

export const PACK_PRODUITS_MAX = 20;

export interface PackComposant { produit_id: number; variant_id: number | null; qty: number; nom: string }

export interface Pack { id: number; nom: string; prix: number; actif: boolean; composants: PackComposant[] }

/** Pack placed among the products of the sale screen, with today's prices of what it holds. */
export interface PackArticle {
  id:         number;
  composants: (PackComposant & { reference: string; valeur: number; normal: number })[];
}

/** What the sale screen sends: refused when the pack has changed meanwhile. */
export interface PackDemande { pack_id: number; qty: number; prix: number; composants: Omit<PackComposant, "nom">[] }

export const cleComposant = (c: { produit_id: number; variant_id?: number | null }) => `${c.produit_id}_${c.variant_id ?? 0}`;

export const memeComposition = (a: Omit<PackComposant, "nom">[], b: Omit<PackComposant, "nom">[]) => {
  const text = (list: typeof a) => list.map(c => `${cleComposant(c)}x${c.qty}`).sort().join();
  return text(a) === text(b);
};

export const contenuPack = (composants: Pick<PackComposant, "nom" | "qty">[]) => composants.map(c => `${c.qty} × ${c.nom}`).join(", ");

/**
 * Lines of `packs` packs: the price is shared out in proportion to the price of each product
 * (`valeur`), in whole francs. A product may take two lines, one franc apart, so that the lines
 * always add up to the price of the pack.
 */
export function repartirPack<T extends { qty: number; valeur: number }>(prix: number, composants: T[], packs: number): { composant: T; prix: number; qty: number }[] {
  const total = composants.reduce((s, c) => s + c.valeur * c.qty, 0);
  const poids = composants.map(c => (total > 0 ? c.valeur * c.qty : c.qty));
  const somme = poids.reduce((s, p) => s + p, 0);
  const exact = poids.map(p => (prix * p) / somme);
  const parts = exact.map(Math.floor);
  const reste = Math.round(prix - parts.reduce((s, p) => s + p, 0));
  // The francs left go to the largest fractions, the first product winning a tie
  exact.map((e, i) => ({ i, fraction: e - parts[i] })).sort((a, b) => b.fraction - a.fraction || a.i - b.i)
    .slice(0, reste).forEach(({ i }) => { parts[i]++; });
  return composants.flatMap((composant, i) => {
    const unite = Math.floor(parts[i] / composant.qty), plus = parts[i] - unite * composant.qty;
    return [{ composant, prix: unite, qty: (composant.qty - plus) * packs }, { composant, prix: unite + 1, qty: plus * packs }].filter(l => l.qty > 0);
  });
}

/** The pack as an article of the sale screen; null when one of its products cannot be sold now. */
export function articleDuPack(pack: Pack, stock: Map<string, BoutiqueStockItem>): (BoutiqueStockItem & { pack: PackArticle }) | null {
  const composants: PackArticle["composants"] = [];
  let quantite = Infinity;
  for (const c of pack.composants) {
    const p = stock.get(cleComposant(c));
    if (!p) return null;
    quantite = Math.min(quantite, Math.floor(p.quantite / c.qty));
    composants.push({
      ...c, nom: p.variant_nom ? `${p.nom} — ${p.variant_nom}` : p.nom, reference: p.reference, valeur: prixVente(p), normal: Number(p.prix_unitaire),
    });
  }
  if (composants.length === 0) return null;
  const normal = composants.reduce((s, c) => s + c.normal * c.qty, 0);
  return {
    produit_id: 0, nom: pack.nom, reference: `PACK-${pack.id}`, variant_nom: contenuPack(composants), image_url: null, categorie_nom: "Packs",
    prix_unitaire: Math.max(normal, pack.prix), remise: Math.max(0, normal - pack.prix), quantite, seuil_alerte: 0, valeur: 0, externe: false,
    pack: { id: pack.id, composants },
  };
}

export function articlesDesPacks(packs: Pack[], stock: BoutiqueStockItem[]): BoutiqueStockItem[] {
  if (packs.length === 0) return [];
  const parCle = new Map(stock.map(p => [cleComposant(p), p]));
  return packs.flatMap(p => { const article = articleDuPack(p, parCle); return article && article.quantite > 0 ? [article] : []; });
}
