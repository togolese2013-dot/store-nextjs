import express from "express";
import { getSession } from "../../lib/auth";
import { hasPageAccess } from "@/lib/admin-permissions";
import { emitAdminEvent } from "../../lib/admin-events";
import { sendBoutiqueVenteNotif } from "../../lib/whatsapp";
import {
  phoneKey, listFactures, listVendeurs, getVentesStats,
  updateFacture, getFactureById,
  listDevis, getDevis, createDevis, updateDevisStatut, deleteDevis, listLivraisons,
  getStockBoutiqueStats,
  backfillEntrepotBoutiqueFinance,
} from "@/lib/admin-db";
import { CreanceError, parseEcheance } from "@/lib/creances";
import { normaliserCode } from "@/lib/coupons";
import { creerVente } from "@/lib/vente-creation";
import { creerRetour, previewRetour } from "@/lib/retours";
import { annonceVente } from "@/lib/notifications-regles";
import { isModeVente } from "@/lib/ventes-regles";
import { actorOf, parseCle, parseId, parseLignes, parseLignesDevis, parseLignesRetour, parseMontant, parsePacks, parsePaiements, parsePoints, parseText, parseVenduLe } from "../../lib/ventes-input";
import { annulerVente, encaisserCommande, previewAnnulation, supprimerVente } from "@/lib/ventes";
import type { AdminPayload } from "../../lib/auth";
import type { FactureFilters } from "@/lib/admin-db";

const router = express.Router();

const DEVIS_STATUTS = ["brouillon", "envoye", "accepte", "refuse", "expire"] as const;

function can(session: AdminPayload, permission: string): boolean {
  return ["super_admin", "admin"].includes(session.role) ||
    hasPageAccess(session.role, session.permissions, "boutique", permission);
}

const canAny = (session: AdminPayload, ...permissions: string[]) => permissions.some(p => can(session, p));

function sendError(res: express.Response, err: unknown) {
  if (err instanceof CreanceError) return res.status(err.status).json({ error: err.message });
  console.error("[ventes]", err);
  return res.status(500).json({ error: "Erreur serveur." });
}

/** Reads one filter of the sales list; an unknown value is an error, not an empty filter. */
function oneOf<T extends string>(value: unknown, allowed: readonly T[], label: string): T | undefined {
  if (value === undefined || value === "") return undefined;
  const found = allowed.find(a => a === value);
  if (!found) throw new CreanceError(`${label} invalide.`);
  return found;
}

function parseDay(value: unknown): string | undefined {
  if (value === undefined || value === "") return undefined;
  const day = String(value);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T00:00:00Z`) : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) throw new CreanceError("Date invalide.");
  return day;
}

function parseFilters(query: express.Request["query"]): FactureFilters {
  const vendeur = query.vendeur === "site" ? "site" : query.vendeur ? Number(query.vendeur) : undefined;
  if (typeof vendeur === "number" && !(Number.isInteger(vendeur) && vendeur > 0)) throw new CreanceError("Vendeur invalide.");
  return {
    search:   String(query.q ?? "").trim() || undefined,
    statut:   oneOf(query.statut,   ["brouillon", "valide", "annule"] as const, "Statut"),
    paiement: oneOf(query.paiement, ["complet", "acompte", "non_paye"] as const, "Paiement"),
    vendeur,
    du: parseDay(query.du),
    au: parseDay(query.au),
  };
}

// ── Factures ──────────────────────────────────────────────────────────────
router.get("/api/admin/ventes/factures", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!canAny(session, "ventes")) return res.status(403).json({ error: "Accès refusé." });
  try {
    const filters = parseFilters(req.query);
    const limit   = Math.min(100, Number(req.query.limit) || 50);
    const offset  = Math.max(0, Number(req.query.offset)  || 0);
    const [{ items, total, montant }, ventesStats, stockStats] = await Promise.all([
      listFactures({ ...filters, limit, offset }),
      // A team member sees their own figures, an administrator those of the shop
      getVentesStats(session.role === "staff" ? Number(session.id) : null),
      getStockBoutiqueStats().catch(() => null),
    ]);
    const stats = {
      ...ventesStats,
      stock_produits: stockStats?.total_produits   ?? 0,
      stock_epuises:  stockStats?.epuises          ?? 0,
    };
    res.json({ items, total, montant, stats });
  } catch (err) {
    if (err instanceof CreanceError) return res.status(err.status).json({ error: err.message });
    const msg = err instanceof Error ? err.message : "Erreur serveur";
    if (msg.includes("doesn't exist") || msg.includes("ER_NO_SUCH_TABLE")) {
      return res.status(503).json({ error: "migration_needed" });
    }
    res.status(500).json({ error: msg });
  }
});

router.get("/api/admin/ventes/vendeurs", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!canAny(session, "ventes")) return res.status(403).json({ error: "Accès refusé." });
  try {
    res.json({ items: await listVendeurs() });
  } catch (err) {
    sendError(res, err);
  }
});

router.post("/api/admin/ventes/factures", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!["super_admin", "admin"].includes(session.role) &&
      !hasPageAccess(session.role, session.permissions, "boutique", "create_vente")) {
    return res.status(403).json({ error: "Accès refusé." });
  }
  try {
    const body       = req.body ?? {};
    const client_nom = parseText(body.client_nom, 255);
    const client_tel = parseText(body.client_tel, 50);
    if (!client_nom) throw new CreanceError("Le nom du client est requis.");
    if (phoneKey(client_tel ?? "").length < 8) {
      throw new CreanceError("Le numéro WhatsApp du client est obligatoire (8 chiffres minimum).");
    }
    const total     = parseMontant(body.total, "Total");
    const packs     = parsePacks(body.packs);
    const lignes    = packs.length > 0 && Array.isArray(body.items) && body.items.length === 0 ? [] : parseLignes(body.items);
    const paiements = parsePaiements(body, total);
    const paye      = paiements.reduce((sum, p) => sum + p.montant, 0);
    const vente     = await creerVente({
      cle: parseCle(body.cle), client_nom, client_tel, lignes, packs, paiements, total,
      remise:        parseMontant(body.remise ?? 0, "Remise"),
      coupon_code:   normaliserCode(body.coupon_code) || null,
      points:        parsePoints(body.points),
      mode:          isModeVente(body.mode_paiement) ? body.mode_paiement : null,
      // Credit sales need a due date, so that they can be followed up in "Créances"
      date_echeance: paye < total ? parseEcheance(body.date_echeance) : null,
      note:          parseText(body.note, 2000),
      livraison:     body.avec_livraison ? {
        adresse: parseText(body.adresse_livraison, 500), contact: parseText(body.contact_livraison, 255), lien: parseText(body.lien_localisation, 500),
      } : null,
      demande_id:    parseId(body.demande_id),
      devis_id:      parseId(body.devis_id),
      attente_id:    parseId(body.attente_id),
      vendu_le:      parseVenduLe(body.vendu_le),
    }, actorOf(session));

    const saved = await getFactureById(vente.id);
    const items = (typeof saved?.items === "string" ? JSON.parse(saved.items) : saved?.items ?? []) as { nom: string; qty: number; total: number }[];
    res.locals.annonce = annonceVente({ client: client_nom, reference: vente.reference, total, remise: Number(saved?.remise ?? 0), items, paiements });

    // Already saved by an earlier attempt: nothing more to announce
    if (vente.nouvelle) {
      emitAdminEvent("vente");
      emitAdminEvent("stock");
      sendBoutiqueVenteNotif({
        telephone: client_tel!, nom: client_nom, reference: vente.reference, total,
        montant_acompte: saved?.montant_acompte != null ? Number(saved.montant_acompte) : null,
        statut_paiement: saved?.statut_paiement ?? null,
        items: items.map(({ nom, qty, total }) => ({ nom, qty, total })),
      }).catch(console.error);
    }
    res.json({ ok: true, id: vente.id, reference: vente.reference });
  } catch (err) {
    sendError(res, err);
  }
});

// ── Retours et échanges ───────────────────────────────────────────────────
router.get("/api/admin/ventes/factures/:id/retour", async (req, res) => {
  try {
    const session = await getSession(req);
    if (!session) return res.status(401).json({ error: "Non autorisé." });
    if (!can(session, "retour_vente")) return res.status(403).json({ error: "Accès refusé." });
    res.json(await previewRetour(Number(req.params.id)));
  } catch (err) {
    sendError(res, err);
  }
});

router.post("/api/admin/ventes/factures/:id/retour", async (req, res) => {
  try {
    const session = await getSession(req);
    if (!session) return res.status(401).json({ error: "Non autorisé." });
    const body = req.body ?? {};
    if (!can(session, "retour_vente") || (body.echange && !can(session, "create_vente"))) {
      return res.status(403).json({ error: "Accès refusé." });
    }
    if (!isModeVente(body.mode)) throw new CreanceError("Mode de paiement invalide.");
    const retour = await creerRetour(Number(req.params.id), {
      cle:     parseCle(body.cle),
      lignes:  parseLignesRetour(body.lignes),
      mode:    body.mode,
      motif:   parseText(body.motif, 500),
      echange: body.echange ? {
        lignes:     parseLignes(body.echange.items),
        remise:     parseMontant(body.echange.remise ?? 0, "Remise"),
        coupon_code: null,
        total:      parseMontant(body.echange.total, "Total"),
        demande_id: null,
      } : null,
    }, actorOf(session));
    emitAdminEvent("vente");
    emitAdminEvent("stock");
    emitAdminEvent("finance");
    res.json({ ok: true, id: retour.id, reference: retour.reference, echange_id: retour.nouvelle?.echange_id ?? null });
  } catch (err) {
    sendError(res, err);
  }
});

router.get("/api/admin/ventes/factures/:id", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  // Also opened from the debts and customer pages
  if (!canAny(session, "ventes", "creances", "boutique-clients")) return res.status(403).json({ error: "Accès refusé." });
  const facture = await getFactureById(Number(req.params.id));
  if (!facture) return res.status(404).json({ error: "Introuvable." });
  res.json(facture);
});

// What a cancellation will give back, shown before the seller confirms
router.get("/api/admin/ventes/factures/:id/annulation", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!can(session, "edit_vente")) return res.status(403).json({ error: "Accès refusé." });
  try {
    res.json(await previewAnnulation(Number(req.params.id)));
  } catch (err) {
    sendError(res, err);
  }
});

router.patch("/api/admin/ventes/factures/:id", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  const isPayment = req.body?.montant_paiement !== undefined;
  if (!can(session, isPayment ? "add_paiement" : "edit_vente")) {
    return res.status(403).json({ error: "Accès refusé." });
  }
  try {
    const id = Number(req.params.id);
    const { statut, statut_paiement, mode_paiement, montant_acompte, montant_paiement, reste_attendu } = req.body;

    if (statut === "annule") {
      await annulerVente(id, actorOf(session));
      emitAdminEvent("vente");
      emitAdminEvent("stock");
      emitAdminEvent("finance");
      return res.json({ ok: true });
    }

    const facture = await getFactureById(id);
    if (!facture) return res.status(404).json({ error: "Vente introuvable." });
    if (facture.source === "retour") {
      return res.status(409).json({ error: "Un retour enregistré ne peut plus être modifié." });
    }
    if (facture.statut === "annule") {
      return res.status(409).json({ error: "Cette vente est annulée : elle ne peut plus être modifiée." });
    }
    if (isPayment && facture.source === "site_order") {
      if (typeof montant_paiement !== "number" || !Number.isFinite(montant_paiement) || montant_paiement <= 0) {
        return res.status(400).json({ error: "Montant invalide." });
      }
      if (typeof reste_attendu !== "number" || !Number.isFinite(reste_attendu)) {
        return res.status(400).json({ error: "Rechargez la page avant d'enregistrer ce paiement." });
      }
      if (!isModeVente(mode_paiement)) return res.status(400).json({ error: "Mode de paiement invalide." });
      await encaisserCommande(
        id, { montant: montant_paiement, mode: mode_paiement, resteAttendu: reste_attendu }, actorOf(session)
      );
      emitAdminEvent("vente");
      emitAdminEvent("finance");
      return res.json({ ok: true });
    }
    // Other payments go through /api/admin/creances/:id/paiement, which also feeds the cash register
    if (isPayment || statut_paiement !== undefined || montant_acompte !== undefined || statut === "paye") {
      return res.status(400).json({ error: "Utilisez « Encaisser » pour enregistrer un paiement." });
    }
    if (statut !== undefined && !["brouillon", "valide"].includes(statut)) {
      return res.status(400).json({ error: "Statut invalide." });
    }
    if (mode_paiement !== undefined && mode_paiement !== facture.mode_paiement && !isModeVente(mode_paiement)) {
      return res.status(400).json({ error: "Mode de paiement invalide." });
    }
    await updateFacture(id, { statut, mode_paiement });
    emitAdminEvent("vente");
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err);
  }
});

router.delete("/api/admin/ventes/factures/:id", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!can(session, "delete_vente")) return res.status(403).json({ error: "Accès refusé." });
  try {
    await supprimerVente(Number(req.params.id), { id: session.id, nom: session.nom });
    emitAdminEvent("vente");
    emitAdminEvent("stock");
    emitAdminEvent("finance");
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err);
  }
});

// ── Devis ─────────────────────────────────────────────────────────────────
router.get("/api/admin/ventes/devis", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!can(session, "proforma")) return res.status(403).json({ error: "Accès refusé." });
  try {
    const search = (req.query.q as string)      || undefined;
    const statut = (req.query.statut as string) || undefined;
    const limit  = Math.min(100, Number(req.query.limit) || 50);
    const offset = Math.max(0, Number(req.query.offset)  || 0);
    const { items, total } = await listDevis({ search, statut, limit, offset });
    res.json({ items, total });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Erreur" });
  }
});

router.get("/api/admin/ventes/devis/:id", async (req, res) => {
  try {
    const session = await getSession(req);
    if (!session) return res.status(401).json({ error: "Non autorisé." });
    if (!canAny(session, "proforma", "create_vente")) return res.status(403).json({ error: "Accès refusé." });
    const devis = await getDevis(Number(req.params.id));
    if (!devis) return res.status(404).json({ error: "Proforma introuvable." });
    res.json(devis);
  } catch (err) {
    sendError(res, err);
  }
});

router.post("/api/admin/ventes/devis", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!can(session, "proforma")) return res.status(403).json({ error: "Accès refusé." });
  try {
    const body = req.body ?? {};
    const client_nom = parseText(body.client_nom, 255);
    if (!client_nom) throw new CreanceError("Le nom du client est requis.");
    // Totals are worked out here, never taken from the browser
    const items      = parseLignesDevis(body.items);
    const sous_total = items.reduce((s, i) => s + i.total, 0);
    const remise     = parseMontant(body.remise ?? 0, "Remise");
    if (remise > sous_total) throw new CreanceError("La remise dépasse le total du proforma.");
    const id = await createDevis({
      client_nom, items, sous_total, remise, total: sous_total - remise,
      client_tel:   parseText(body.client_tel, 50) ?? undefined,
      valide_jusqu: body.valide_jusqu ? parseEcheance(body.valide_jusqu) : undefined,
      note:         parseText(body.note, 2000) ?? undefined,
      admin_id:     session.id,
    });
    res.json({ ok: true, id });
  } catch (err) {
    sendError(res, err);
  }
});

router.patch("/api/admin/ventes/devis/:id", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!can(session, "proforma")) return res.status(403).json({ error: "Accès refusé." });
  try {
    const statut = DEVIS_STATUTS.find(s => s === req.body?.statut);
    if (!statut) return res.status(400).json({ error: "Statut invalide." });
    // affectedRows counts matched rows, so an unchanged status is not reported as missing
    if (!await updateDevisStatut(Number(req.params.id), statut)) {
      return res.status(404).json({ error: "Proforma introuvable." });
    }
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err);
  }
});

router.delete("/api/admin/ventes/devis/:id", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!can(session, "proforma")) return res.status(403).json({ error: "Accès refusé." });
  try {
    if (!await deleteDevis(Number(req.params.id))) return res.status(404).json({ error: "Proforma introuvable." });
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err);
  }
});

// ── Livraisons ventes ─────────────────────────────────────────────────────
router.get("/api/admin/ventes/livraisons", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!canAny(session, "ventes", "livraisons")) return res.status(403).json({ error: "Accès refusé." });
  try {
    const limit  = Math.min(100, Number(req.query.limit) || 50);
    const offset = Math.max(0, Number(req.query.offset)  || 0);
    const { items, total } = await listLivraisons({ limit, offset });
    res.json({ items, total });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Erreur" });
  }
});

// One-shot backfill — call once via curl or Postman, super_admin only
router.post("/api/admin/ventes/backfill-entrepot-finance", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!["super_admin", "admin"].includes(session.role)) {
    return res.status(403).json({ error: "Accès refusé." });
  }
  try {
    const result = await backfillEntrepotBoutiqueFinance();
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Erreur" });
  }
});

export default router;
