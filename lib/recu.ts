import type { Facture, FactureItem } from "./admin-db";
import { formatPoints } from "./clients-regles";
import { formatPrice } from "./utils";

export interface Recu {
  reference:     string;
  client_nom:    string;
  client_tel:    string | null;
  items:         { nom: string; qty: number; total: number }[];
  remise:        number; // without the coupon and the points
  coupon:        { code: string; montant: number } | null;
  points:        { nombre: number; montant: number } | null;
  total:         number;
  paye:          number;
  date_echeance: string | null;
}

export function parseItems(raw: unknown): FactureItem[] {
  try {
    const items: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(items) ? items : [];
  } catch {
    return []; // unreadable old sale
  }
}

/** The discount typed by the seller, the coupon and the points, which `remise` adds up. */
export function remisesOf(f: Pick<Facture, "remise" | "coupon_code" | "coupon_montant" | "points_utilises" | "points_montant">): Pick<Recu, "remise" | "coupon" | "points"> {
  const coupon = f.coupon_code ? { code: f.coupon_code, montant: Number(f.coupon_montant ?? 0) } : null;
  const points = Number(f.points_montant) > 0 ? { nombre: Number(f.points_utilises), montant: Number(f.points_montant) } : null;
  return { remise: Number(f.remise ?? 0) - (coupon?.montant ?? 0) - (points?.montant ?? 0), coupon, points };
}

export function recuOf(f: Facture): Recu {
  const paid = f.statut === "paye" || f.statut_paiement === "paye_total" || f.statut_paiement === "paye";
  return {
    reference: f.reference, client_nom: f.client_nom, client_tel: f.client_tel ?? null, items: parseItems(f.items),
    ...remisesOf(f), total: Number(f.total), paye: paid ? Number(f.total) : Number(f.montant_acompte ?? 0),
    date_echeance: f.date_echeance ? String(f.date_echeance).slice(0, 10) : null,
  };
}

/** WhatsApp conversation with a client, the message already typed. Null without a usable number. */
export function lienWhatsApp(telephone: string | null, text: string): string | null {
  const digits = (telephone ?? "").replace(/\D/g, "").replace(/^00/, "");
  if (digits.length < 8) return null;
  // Numbers of 8 digits are Togolese ones, typed without the country code
  return `https://wa.me/${digits.length === 8 ? `228${digits}` : digits}?text=${encodeURIComponent(text)}`;
}

/** Receipt of a sale, ready to send. */
export function lienRecu(r: Recu): string | null {
  const reste = r.total - r.paye;
  return lienWhatsApp(r.client_tel, [
    `Bonjour ${r.client_nom}, merci pour votre achat chez Togolese Shop.`,
    "",
    `*Reçu ${r.reference}*`,
    ...r.items.map(i => `${i.qty} × ${i.nom} : ${formatPrice(i.total)}`),
    ...(r.remise > 0 ? [`Remise : ${formatPrice(r.remise)}`] : []),
    ...(r.coupon ? [`Coupon ${r.coupon.code} : − ${formatPrice(r.coupon.montant)}`] : []),
    ...(r.points ? [`${formatPoints(r.points.nombre)} : − ${formatPrice(r.points.montant)}`] : []),
    `*Total : ${formatPrice(r.total)}*`,
    ...(reste > 0 ? [
      `Payé : ${formatPrice(r.paye)}`,
      `Reste à payer : ${formatPrice(reste)}${r.date_echeance ? `, avant le ${r.date_echeance.split("-").reverse().join("/")}` : ""}`,
    ] : ["Payé en totalité."]),
  ].join("\n"));
}
