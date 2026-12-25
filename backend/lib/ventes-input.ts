import { CreanceError } from "@/lib/creances";
import type { FactureItem } from "@/lib/admin-db";
import { PACK_PRODUITS_MAX, type PackDemande } from "@/lib/packs-regles";
import type { Etat, LigneRetour } from "@/lib/retours";
import type { LigneDemandee, Paiement, VendeurActor } from "@/lib/vente-creation";
import { isModeVente } from "@/lib/ventes-regles";
import type { AdminPayload } from "./auth";

// Checks of what the sale screens send. Every failure is a message for the seller.

export function actorOf(session: AdminPayload): VendeurActor {
  return {
    id: session.id, nom: session.nom, compte: session.role === "staff" ? "staff" : "admin",
    admin: ["super_admin", "admin"].includes(session.role),
  };
}

export function parseText(value: unknown, max: number): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

/** Whole francs: the shop has no cents. */
export function parseMontant(value: unknown, label: string): number {
  const n = typeof value === "string" && value.trim() ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 1e10) throw new CreanceError(`${label} invalide.`);
  return n;
}

/** Loyalty points used on a sale; none when left out. */
export function parsePoints(value: unknown): number {
  const points = Number(value ?? 0);
  if (!Number.isSafeInteger(points) || points < 0 || points > 10_000_000) throw new CreanceError("Nombre de points invalide.");
  return points;
}

export function parseId(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new CreanceError("Identifiant invalide.");
  return id;
}

const OFFLINE_MAX_MS = 90 * 24 * 3600 * 1000, CLOCK_MARGIN_MS = 5 * 60 * 1000;

/**
 * When a sale sent later was really made. A date that cannot be right (device with a wrong clock) is
 * left out instead of refused: the sale itself did happen.
 */
export function parseVenduLe(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const age = Date.now() - Date.parse(value);
  return age >= -CLOCK_MARGIN_MS && age <= OFFLINE_MAX_MS ? new Date(value) : null;
}

export function parseCle(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !/^[\w-]{16,64}$/.test(value)) throw new CreanceError("Clé de vente invalide.");
  return value;
}

function parseQty(value: unknown): number {
  const qty = Number(value);
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > 100_000) throw new CreanceError("Quantité invalide.");
  return qty;
}

function parseList(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length === 0) throw new CreanceError("Ajoutez au moins un article.");
  if (value.length > 200 || value.some(v => !v || typeof v !== "object")) throw new CreanceError("Liste d'articles invalide.");
  return value;
}

export function parseLignes(value: unknown): LigneDemandee[] {
  return parseList(value).map(i => {
    const produit_id = parseId(i.produit_id);
    if (!produit_id) throw new CreanceError("Un article n'est pas dans le stock : choisissez-le dans la liste.");
    return { produit_id, variant_id: parseId(i.variant_id), qty: parseQty(i.qty), prix: parseMontant(i.prix, "Prix") };
  });
}

/** Products of a pack, on the sale screen or on the page of the packs. */
export function parseComposants(value: unknown): PackDemande["composants"] {
  const list = parseList(value).map(c => {
    const produit_id = parseId(c.produit_id);
    if (!produit_id) throw new CreanceError("Produit invalide.");
    return { produit_id, variant_id: parseId(c.variant_id), qty: parseQty(c.qty) };
  });
  if (list.length > PACK_PRODUITS_MAX) throw new CreanceError(`Un pack contient ${PACK_PRODUITS_MAX} produits au plus.`);
  return list;
}

/** Packs of a sale; none on the screens opened before they existed. */
export function parsePacks(value: unknown): PackDemande[] {
  if (value === undefined || (Array.isArray(value) && value.length === 0)) return [];
  return parseList(value).map(p => {
    const pack_id = parseId(p.pack_id);
    if (!pack_id) throw new CreanceError("Pack invalide.");
    return { pack_id, qty: parseQty(p.qty), prix: parseMontant(p.prix, "Prix"), composants: parseComposants(p.composants) };
  });
}

export function parseLignesRetour(value: unknown): LigneRetour[] {
  return parseList(value).map(i => {
    const ligne = Number(i.ligne), etat = i.etat;
    if (!Number.isSafeInteger(ligne) || ligne < 0) throw new CreanceError("Article invalide.");
    if (etat !== "revendable" && etat !== "abime") throw new CreanceError("Indiquez l'état de l'article.");
    return { ligne, qty: parseQty(i.qty), etat: etat satisfies Etat };
  });
}

/** Lines of a proforma. A product outside the shop's catalogue has no id: its name is then all we know. */
export function parseLignesDevis(value: unknown): FactureItem[] {
  return parseList(value).map(i => {
    const nom = parseText(i.nom, 255);
    if (!nom) throw new CreanceError("Donnez un nom à chaque produit.");
    const produit_id = i.produit_id === 0 ? null : parseId(i.produit_id);
    const variant_id = produit_id ? parseId(i.variant_id) : null;
    const qty = parseQty(i.qty), prix = parseMontant(i.prix, `Prix de « ${nom} »`);
    return {
      produit_id: produit_id ?? 0, nom, reference: parseText(i.reference, 100) ?? "", qty, prix, total: prix * qty,
      ...(variant_id ? { variant_id } : {}),
    };
  });
}

/**
 * Payments of a sale, one per mode. Screens opened before this version still send a status,
 * a mode and a deposit instead.
 */
export function parsePaiements(body: Record<string, unknown>, total: number): Paiement[] {
  let raw = body.paiements;
  if (raw === undefined) {
    const montant = body.statut_paiement === "paye_total" ? total : body.statut_paiement === "acompte" ? body.montant_acompte : 0;
    raw = Number(montant) > 0 ? [{ mode: body.mode_paiement, montant }] : [];
  }
  if (!Array.isArray(raw) || raw.length > 4) throw new CreanceError("Paiement invalide.");
  const paiements = raw.map((p): Paiement => {
    const montant = parseMontant(p?.montant, "Montant payé");
    if (!isModeVente(p?.mode)) throw new CreanceError("Mode de paiement invalide.");
    if (montant <= 0) throw new CreanceError("Saisissez le montant de chaque paiement.");
    return { mode: p.mode, montant };
  });
  if (new Set(paiements.map(p => p.mode)).size !== paiements.length) throw new CreanceError("Un mode de paiement est saisi deux fois.");
  return paiements;
}
