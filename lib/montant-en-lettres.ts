// Amounts written out in French, as printed on commercial documents.

const UNITES = [
  "zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze",
  "treize", "quatorze", "quinze", "seize", "dix-sept", "dix-huit", "dix-neuf",
];
const DIZAINES = ["", "", "vingt", "trente", "quarante", "cinquante", "soixante", "soixante", "quatre-vingt", "quatre-vingt"];

// "vingt" and "cent" take an s only at the end of the number, or before "million" and "milliard"
function sousCent(n: number, accord: boolean): string {
  if (n < 20) return UNITES[n];
  const dizaine = Math.floor(n / 10);
  const reste   = dizaine === 7 || dizaine === 9 ? n % 10 + 10 : n % 10;
  if (reste === 0) return DIZAINES[dizaine] + (dizaine === 8 && accord ? "s" : "");
  const et = (reste === 1 || reste === 11) && dizaine < 8;
  return `${DIZAINES[dizaine]}${et ? " et " : "-"}${UNITES[reste]}`;
}

function sousMille(n: number, accord: boolean): string {
  const centaines = Math.floor(n / 100), reste = n % 100;
  if (centaines === 0) return sousCent(reste, accord);
  const cent = centaines === 1 ? "cent" : `${UNITES[centaines]} cent${reste === 0 && accord ? "s" : ""}`;
  return reste === 0 ? cent : `${cent} ${sousCent(reste, accord)}`;
}

function nombreEnLettres(n: number): string {
  if (n === 0) return UNITES[0];
  const parts: string[] = [];
  const milliards = Math.floor(n / 1e9), millions = Math.floor(n / 1e6) % 1000, milliers = Math.floor(n / 1000) % 1000, reste = n % 1000;
  if (milliards) parts.push(`${sousMille(milliards, true)} milliard${milliards > 1 ? "s" : ""}`);
  if (millions)  parts.push(`${sousMille(millions, true)} million${millions > 1 ? "s" : ""}`);
  if (milliers)  parts.push(milliers === 1 ? "mille" : `${sousMille(milliers, false)} mille`);
  if (reste)     parts.push(sousMille(reste, true));
  return parts.join(" ");
}

/** 75000 → "soixante-quinze mille francs CFA". Covers amounts below 1 000 milliards. */
export function montantEnLettres(montant: number): string {
  const n = Math.round(montant);
  // "un million de francs", but "un million cinq cent mille francs"
  const liaison = n >= 1e6 && n % 1e6 === 0 ? "de " : "";
  return `${nombreEnLettres(n)} ${liaison}franc${n > 1 ? "s" : ""} CFA`;
}
