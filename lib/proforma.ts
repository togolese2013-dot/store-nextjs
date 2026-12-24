// Shared by the preview of a proforma and its PDF: both must look the same.

export const SHOP = {
  adresse: "Kégué, derrière l'hôtel O'Balkan, Lomé, Togo",
  tel:     "+228 90 22 64 91",
  email:   "contact@togolese.fr",
};

/** Closer lines from 3 products on, to stay on one page. */
export const estSerre = (products: number) => products > 2;

/** Sizes tried in turn until the sheet fits on one page. When none does, the normal size is kept over several pages. */
export const ECHELLES = [1, 0.96, 0.92, 0.88, 0.84, 0.8, 0.76];

export function dateLongue(d: string | Date) {
  return new Date(d).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
}
