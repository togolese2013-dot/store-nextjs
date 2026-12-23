import express from "express";
import { getSession } from "../../lib/auth";
import type { AdminPayload } from "../../lib/auth";
import { emitAdminEvent } from "../../lib/admin-events";
import { hasPageAccess } from "@/lib/admin-permissions";
import {
  listFinanceEntries, getFinanceStats, createFinanceEntry,
  updateFinanceEntry, deleteFinanceEntry,
} from "@/lib/admin-db";
import { CLOTURE_MODES, cloturer, getClotures } from "@/lib/clotures";
import type { Montants } from "@/lib/clotures";
import { CreanceError } from "@/lib/creances";
import { db } from "@/lib/db";

const router = express.Router();

const ENTRY_TYPES = ["caisse", "depense", "rentree", "transfert"];

const isAdmin = (s: AdminPayload) => ["super_admin", "admin"].includes(s.role);

const can = (s: AdminPayload, ...permissions: string[]) =>
  isAdmin(s) || permissions.some(p => hasPageAccess(s.role, s.permissions, "boutique", p));

/** Checks the session and the given access rule, and maps errors to responses. */
function guarded(
  allowed: (session: AdminPayload) => boolean,
  handler: (req: express.Request, res: express.Response, session: AdminPayload) => Promise<unknown>
) {
  return async (req: express.Request, res: express.Response) => {
    const session = await getSession(req);
    if (!session) return res.status(401).json({ error: "Non autorisé." });
    if (!allowed(session)) return res.status(403).json({ error: "Accès refusé." });
    try {
      await handler(req, res, session);
    } catch (err) {
      if (err instanceof CreanceError) return res.status(err.status).json({ error: err.message });
      console.error("[finance]", err);
      res.status(500).json({ error: "Erreur serveur." });
    }
  };
}

router.get("/api/admin/finance", guarded(s => can(s, "finance"), async (req, res) => {
  const type   = (req.query.type as string) || undefined;
  const search = (req.query.q as string)    || undefined;
  const limit  = Math.min(100, Number(req.query.limit) || 50);
  const offset = Math.max(0,   Number(req.query.offset) || 0);
  const [{ items, total }, stats] = await Promise.all([
    listFinanceEntries({ type, search, limit, offset }),
    getFinanceStats(),
  ]);
  res.json({ items, total, stats });
}));

router.post("/api/admin/finance", guarded(s => can(s, "finance"), async (req, res, session) => {
  const { type, mode_paiement, compte_destination, categorie, description, montant, date_entree } = req.body;
  if (!type || !montant || !date_entree) throw new CreanceError("type, montant et date_entree sont requis.");
  // Sales feed the register themselves, never through this route
  if (!ENTRY_TYPES.includes(type)) throw new CreanceError("Type d'écriture invalide.");
  if (type === "transfert" && !compte_destination) throw new CreanceError("compte_destination requis pour un transfert.");
  const id = await createFinanceEntry({
    type, mode_paiement, compte_destination, categorie, description,
    montant: Number(montant), date_entree, admin_id: session.id, admin_nom: session.nom,
  });
  emitAdminEvent("finance");
  res.status(201).json({ ok: true, id });
}));

// ── Clôtures de caisse (before /:id routes) ───────────────────────────────

function parseMontants(value: unknown, label: string): Montants {
  const source = (value ?? {}) as Record<string, unknown>;
  const entries = CLOTURE_MODES.map(mode => {
    const montant = source[mode];
    if (typeof montant !== "number" || !Number.isFinite(montant) || Math.abs(montant) > 1e12) {
      throw new CreanceError(`${label} invalide.`);
    }
    return [mode, montant] as const;
  });
  return Object.fromEntries(entries) as Montants;
}

router.get("/api/admin/finance/clotures", guarded(s => can(s, "finance", "cloture_caisse"), async (_req, res) => {
  res.json(await getClotures());
}));

router.post("/api/admin/finance/clotures", guarded(s => can(s, "cloture_caisse"), async (req, res, session) => {
  const compte  = parseMontants(req.body?.compte, "Montant compté");
  const attendu = parseMontants(req.body?.attendu, "Montant attendu");
  if (CLOTURE_MODES.some(m => compte[m] < 0)) throw new CreanceError("Un montant compté ne peut pas être négatif.");
  const motif = String(req.body?.motif ?? "").trim();
  if (motif.length > 500) throw new CreanceError("Motif trop long (500 caractères maximum).");
  const id = await cloturer({ compte, attendu, motif }, { id: session.id, nom: session.nom });
  emitAdminEvent("finance");
  res.status(201).json({ ok: true, id });
}));

// ── Corrections: admins only ──────────────────────────────────────────────

router.patch("/api/admin/finance/:id", guarded(isAdmin, async (req, res) => {
  await updateFinanceEntry(Number(req.params.id), req.body);
  emitAdminEvent("finance");
  res.json({ ok: true });
}));

router.delete("/api/admin/finance/:id", guarded(isAdmin, async (req, res) => {
  await deleteFinanceEntry(Number(req.params.id));
  emitAdminEvent("finance");
  res.json({ ok: true });
}));

router.delete("/api/admin/finance", guarded(s => s.role === "super_admin", async (_req, res) => {
  await db.execute("TRUNCATE TABLE finance_entries");
  emitAdminEvent("finance");
  res.json({ ok: true });
}));

export default router;
