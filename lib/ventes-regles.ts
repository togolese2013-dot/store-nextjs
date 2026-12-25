/** Sales rules shared by the screens and the API. The API is the one that enforces them. */

export const MODES_VENTE = ["especes", "mix_by_yas", "moov_money", "virement_bancaire"] as const;
export type ModeVente = typeof MODES_VENTE[number];

export const isModeVente = (mode: unknown): mode is ModeVente => MODES_VENTE.includes(mode as ModeVente);

/** Above this share of the sale, a seller needs the agreement of an administrator. */
export const REMISE_MAX_POURCENT = 10;

export const depassePlafond = (remise: number, sousTotal: number) =>
  remise > 0 && remise * 100 > sousTotal * REMISE_MAX_POURCENT;

export const pourcentRemise = (remise: number, sousTotal: number) =>
  sousTotal > 0 ? Math.round((remise / sousTotal) * 1000) / 10 : 0;

/** Number printed on the receipt of a sale made offline, before it has its reference. Comes from its key. */
export const numeroProvisoire = (cle: string) => `HL-${cle.slice(0, 6).toUpperCase()}`;

/** Text of the QR code stuck on a product. */
export const codeProduit = (p: { reference: string; variant_id?: number | null }) =>
  p.variant_id ? `${p.reference}#${p.variant_id}` : p.reference;

// ── Promotions and coupons ────────────────────────────────────────────────────

/** Price asked today in the shop: the promotional price when there is one, as on the website. */
export const prixVente = (p: { prix_unitaire: number; remise?: number | null }) =>
  Math.max(0, Number(p.prix_unitaire) - Math.max(0, Number(p.remise) || 0));

/** Same rule as the website: no coupon as soon as one article is already reduced. */
export const COUPON_AVEC_PROMO: boolean = false;

export interface CouponRegle {
  code:      string;
  type:      "percent" | "fixed";
  valeur:    number;
  min_order: number;
}

/** Why a valid coupon does not apply to this sale, or "" when it does. */
export function refusCoupon(coupon: CouponRegle, sousTotal: number, articleReduit: boolean): string {
  if (articleReduit && !COUPON_AVEC_PROMO) return "Un coupon ne s'applique pas quand un article est déjà en promotion.";
  if (sousTotal < coupon.min_order) return `Ce coupon demande un achat d'au moins ${coupon.min_order.toLocaleString("fr-FR")} FCFA.`;
  return "";
}

/** Whole francs, never more than the amount. */
export const montantCoupon = (coupon: Pick<CouponRegle, "type" | "valeur">, montant: number) =>
  Math.min(montant, coupon.type === "fixed" ? coupon.valeur : Math.round((montant * coupon.valeur) / 100));
