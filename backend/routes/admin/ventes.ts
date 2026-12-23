import express from "express";
import { getSession } from "../../lib/auth";
import { hasPageAccess } from "@/lib/admin-permissions";
import { emitAdminEvent } from "../../lib/admin-events";
import { sendBoutiqueVenteNotif } from "../../lib/whatsapp";
import {
  phoneKey, listFactures, listVendeurs, createVenteWithStock, getVentesStats,
  updateFacture, getFactureById,
  listDevis, createDevis, updateDevisStatut, deleteDevis, listLivraisons,
  getFinanceStats, getStockBoutiqueStats,
  backfillEntrepotBoutiqueFinance,
} from "@/lib/admin-db";
import { CreanceError, ensureCreancesSchema, parseEcheance } from "@/lib/creances";
import { annulerVente, encaisserCommande, previewAnnulation, supprimerVente } from "@/lib/ventes";
import type { AdminPayload } from "../../lib/auth";
import type { FactureFilters } from "@/lib/admin-db";

const router = express.Router();

const MODES_PAIEMENT = ["especes", "mix_by_yas", "moov_money", "virement_bancaire"];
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
    const [{ items, total, montant }, ventesStats, financeStats, stockStats] = await Promise.all([
      listFactures({ ...filters, limit, offset }),
      getVentesStats(),
      getFinanceStats().catch(() => null),
      getStockBoutiqueStats().catch(() => null),
    ]);
    const stats = {
      ...ventesStats,
      total_recettes: financeStats?.total_recettes ?? 0,
      total_depenses: financeStats?.total_depenses ?? 0,
      solde_net:      financeStats?.solde_net      ?? 0,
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
    const body = req.body;
    if (!body.client_nom || !body.items?.length) {
      return res.status(400).json({ error: "client_nom et items sont requis." });
    }
    // Credit sales need a due date, so that they can be followed up in "Créances"
    const isCredit      = ["acompte", "non_paye"].includes(body.statut_paiement);
    const date_echeance = isCredit ? parseEcheance(body.date_echeance) : null;
    if (phoneKey(String(body.client_tel ?? "")).length < 8) {
      throw new CreanceError("Le numéro WhatsApp du client est obligatoire (8 chiffres minimum).");
    }
    if (body.statut_paiement === "acompte") {
      const acompte = Number(body.montant_acompte);
      if (!(acompte > 0 && acompte < Number(body.total))) {
        throw new CreanceError("L'acompte doit être supérieur à 0 et inférieur au total.");
      }
    }
    await ensureCreancesSchema();
    const { id, reference } = await createVenteWithStock({ ...body, date_echeance, admin_id: session.id });
    emitAdminEvent("vente");
    if (body.client_tel) {
      const rawItems = typeof body.items === "string" ? JSON.parse(body.items) : body.items ?? [];
      sendBoutiqueVenteNotif({
        telephone:       body.client_tel,
        nom:             body.client_nom,
        reference,
        total:           Number(body.total ?? 0),
        montant_acompte: body.montant_acompte ? Number(body.montant_acompte) : null,
        statut_paiement: body.statut_paiement ?? null,
        items:           rawItems.map((i: { nom?: string; qty?: number; total?: number }) => ({
          nom:   i.nom ?? "Produit",
          qty:   i.qty ?? 1,
          total: i.total ?? 0,
        })),
      }).catch(console.error);
    }
    res.json({ ok: true, id });
  } catch (err) {
    if (err instanceof CreanceError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: err instanceof Error ? err.message : "Erreur" });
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
      await annulerVente(id, { id: session.id, nom: session.nom });
      emitAdminEvent("vente");
      emitAdminEvent("stock");
      emitAdminEvent("finance");
      return res.json({ ok: true });
    }

    const facture = await getFactureById(id);
    if (!facture) return res.status(404).json({ error: "Vente introuvable." });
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
      if (!MODES_PAIEMENT.includes(mode_paiement)) return res.status(400).json({ error: "Mode de paiement invalide." });
      await encaisserCommande(
        id, { montant: montant_paiement, mode: mode_paiement, resteAttendu: reste_attendu }, { id: session.id, nom: session.nom }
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

router.post("/api/admin/ventes/devis", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!can(session, "proforma")) return res.status(403).json({ error: "Accès refusé." });
  try {
    const body = req.body;
    if (!body.client_nom || !body.items?.length) {
      return res.status(400).json({ error: "client_nom et items sont requis." });
    }
    const id = await createDevis({ ...body, admin_id: session.id });
    res.json({ ok: true, id });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Erreur" });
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
