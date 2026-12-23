/** Kinds of expenses offered in the form. Older entries have none ("À classer"). Safe for client and server. */
export const CATEGORIES_DEPENSE = [
  "Marchandise", "Transport et colis", "Loyer et factures", "Salaires", "Tontine",
  "Dépôt", "Repas", "Direction", "Régularisation", "Autre",
] as const;

/** Filter value for the expenses that have no category yet. */
export const SANS_CATEGORIE = "aucune";

export const isCategorieDepense = (value: unknown): value is typeof CATEGORIES_DEPENSE[number] =>
  CATEGORIES_DEPENSE.includes(value as typeof CATEGORIES_DEPENSE[number]);
