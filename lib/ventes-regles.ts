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

/** Text of the QR code stuck on a product. */
export const codeProduit = (p: { reference: string; variant_id?: number | null }) =>
  p.variant_id ? `${p.reference}#${p.variant_id}` : p.reference;
