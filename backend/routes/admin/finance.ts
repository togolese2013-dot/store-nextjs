import express from "express";
import { getSession } from "../../lib/auth";
import type { AdminPayload } from "../../lib/auth";
import { emitAdminEvent } from "../../lib/admin-events";
import { hasPageAccess } from "@/lib/admin-permissions";
import {
  getFinanceStats, createFinanceEntry, updateFinanceEntry, deleteFinanceEntry,
} from "@/lib/admin-db";
import { CLOTURE_MODES, cloturer, getClotures } from "@/lib/clotures";
import type { ClotureMode, Montants } from "@/lib/clotures";
import { getFinanceMois, getFinanceUtilisateurs, listFinance } from "@/lib/finance";
import type { FinanceListType } from "@/lib/finance";
import { isCategorieDepense, SANS_CATEGORIE } from "@/lib/finance-categories";
import { CreanceError } from "@/lib/creances";
import { db } from "@/lib/db";

const router = express.Router();

const ENTRY_TYPES = ["caisse", "depense", "rentree", "transfert"] as const;
const LIST_TYPES: FinanceListType[] = ["depense", "rentree", "transfert"];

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

const isMode = (value: unknown): value is ClotureMode => CLOTURE_MODES.includes(value as ClotureMode);

/** A real calendar day written YYYY-MM-DD. */
const isDay = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);

/** Unknown filter values are ignored, as if they had not been given. */
router.get("/api/admin/finance", guarded(s => can(s, "finance"), async (req, res) => {
  const text = (key: string) => typeof req.query[key] === "string" ? (req.query[key] as string).trim().slice(0, 150) : "";
  const type = LIST_TYPES.find(t => t === text("type"));
  const du = text("du"), au = text("au"), compte = text("compte"), categorie = text("categorie");
  const [list, stats, mois, utilisateurs] = await Promise.all([
    listFinance({
      type,
      search:      text("q") || undefined,
      du:          isDay(du) ? du : undefined,
      au:          isDay(au) ? au : undefined,
      compte:      isMode(compte) ? compte : undefined,
      categorie:   type === "depense" && (categorie === SANS_CATEGORIE || isCategorieDepense(categorie)) ? categorie : undefined,
      utilisateur: text("utilisateur") || undefined,
      limit:       Math.min(100, Math.max(1, Math.trunc(Number(req.query.limit)) || 50)),
      offset:      Math.max(0, Math.trunc(Number(req.query.offset)) || 0),
    }),
    getFinanceStats(),
    getFinanceMois(),
    getFinanceUtilisateurs(),
  ]);
  res.json({ ...list, stats, mois, utilisateurs });
}));

function parseMontant(value: unknown): number {
  const montant = Number(value);
  if (!Number.isFinite(montant) || montant <= 0 || montant > 1e12) throw new CreanceError("Montant invalide.");
  return montant;
}

function parseMode(value: unknown): ClotureMode {
  if (!isMode(value)) throw new CreanceError("Compte invalide.");
  return value;
}

function parseDescription(value: unknown): string | null {
  const description = String(value ?? "").trim();
  if (description.length > 1000) throw new CreanceError("Description trop longue (1000 caractères maximum).");
  return description || null;
}

function parseCategorie(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (!isCategorieDepense(value)) throw new CreanceError("Catégorie invalide.");
  return value;
}

router.post("/api/admin/finance", guarded(s => can(s, "finance"), async (req, res, session) => {
  const body = req.body ?? {};
  // Sales feed the register themselves, never through this route
  const type = ENTRY_TYPES.find(t => t === body.type);
  if (!type) throw new CreanceError("Type d'écriture invalide.");
  if (!isDay(body.date_entree)) throw new CreanceError("Date invalide.");
  const mode        = parseMode(body.mode_paiement ?? "especes");
  const destination = type === "transfert" ? parseMode(body.compte_destination) : null;
  if (destination === mode) throw new CreanceError("Les deux comptes du transfert doivent être différents.");
  const id = await createFinanceEntry({
    type, mode_paiement: mode, compte_destination: destination,
    categorie:   type === "depense" ? parseCategorie(body.categorie) : null,
    description: parseDescription(body.description),
    montant:     parseMontant(body.montant),
    date_entree: body.date_entree, admin_id: session.id, admin_nom: session.nom,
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
  const body = req.body ?? {};
  await updateFinanceEntry(Number(req.params.id), {
    ...(body.mode_paiement !== undefined && { mode_paiement: parseMode(body.mode_paiement) }),
    ...(body.categorie     !== undefined && { categorie:     parseCategorie(body.categorie) }),
    ...(body.description   !== undefined && { description:   parseDescription(body.description) }),
    ...(body.montant       !== undefined && { montant:       parseMontant(body.montant) }),
  });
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
