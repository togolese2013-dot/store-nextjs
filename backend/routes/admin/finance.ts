import express from "express";
import { getSession } from "../../lib/auth";
import type { AdminPayload } from "../../lib/auth";
import { emitAdminEvent } from "../../lib/admin-events";
import { notifier } from "../../lib/notifications";
import { hasPageAccess } from "@/lib/admin-permissions";
import {
  getFinanceStats, createFinanceEntry, updateFinanceEntry,
} from "@/lib/admin-db";
import { hasCaisse } from "@/lib/caisse-acces";
import {
  depenserCompte, donner, isDonEntry, isRemiseEntry, isVenteEntry, listCaisses, listComptesVendeur, listOperations, listRemises, listRemisesEnAttente, listVentesCaisse, PAGE, remettre, repondreRemise, supprimerEcriture, transferer,
} from "@/lib/caisses";
import type { CaisseId } from "@/lib/caisses";
import { CLOTURE_MODES, cloturer, emptyMontants, getClotures } from "@/lib/clotures";
import type { ClotureMode, Montants } from "@/lib/clotures";
import { getFinanceMois, getFinanceUtilisateurs, listFinance } from "@/lib/finance";
import type { FinanceListType } from "@/lib/finance";
import { isCategorieDepense, SANS_CATEGORIE } from "@/lib/finance-categories";
import { CreanceError } from "@/lib/creances";
import { db, formatPrice } from "@/lib/db";

const router = express.Router();

const ENTRY_TYPES = ["caisse", "depense", "rentree", "transfert"] as const;
const LIST_TYPES: FinanceListType[] = ["depense", "rentree", "transfert"];

const isAdmin = (s: AdminPayload) => ["super_admin", "admin"].includes(s.role);

const can = (s: AdminPayload, ...permissions: string[]) =>
  isAdmin(s) || permissions.some(p => hasPageAccess(s.role, s.permissions, "boutique", p));

/** Team members only ever reach their own till, whatever the request says. */
const hasOwnCaisse = (s: AdminPayload) => hasCaisse(s.role, s.permissions);
const canUseCaisse = (s: AdminPayload) => isAdmin(s) || hasOwnCaisse(s);
const ownCaisse    = (s: AdminPayload): CaisseId => (isAdmin(s) ? null : s.id);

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
router.get("/api/admin/finance", guarded(isAdmin, async (req, res) => {
  const text = (key: string) => typeof req.query[key] === "string" ? (req.query[key] as string).trim().slice(0, 150) : "";
  const type = LIST_TYPES.find(t => t === text("type"));
  const du = text("du"), au = text("au"), compte = text("compte"), categorie = text("categorie");
  const [list, stats, mois, utilisateurs, caisses, remises] = await Promise.all([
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
    listCaisses(),
    listRemisesEnAttente(),
  ]);
  res.json({ ...list, stats, mois, utilisateurs, caisses, remises });
}));

// ── One till: figures and one of its lists ────────────────────────────────

const ONGLETS = ["ventes", "rentrees", "depenses", "transferts", "remises", "clotures"] as const;

function parseCaisse(session: AdminPayload, value: unknown): CaisseId {
  if (!isAdmin(session)) return session.id;
  if (value === "principale") return null;
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new CreanceError("Caisse invalide.");
  return id;
}

router.get("/api/admin/finance/caisse", guarded(canUseCaisse, async (req, res, session) => {
  const id     = parseCaisse(session, req.query.id);
  const onglet = ONGLETS.find(o => o === req.query.onglet) ?? "ventes";
  const offset = Math.max(0, Math.trunc(Number(req.query.offset)) || 0);
  const compte = req.query.compte;
  const list = async (): Promise<{ items: unknown[]; total: number }> => {
    if (id !== null && isMode(compte)) return listOperations(id, compte, offset);
    if (onglet === "ventes")   return listVentesCaisse(id, offset);
    if (onglet === "rentrees") return listFinance({ type: "rentree", caisse: id, limit: PAGE, offset });
    if (onglet === "depenses") return listFinance({ type: "depense", caisse: id, limit: PAGE, offset });
    if (onglet === "transferts") return listFinance({ type: "transfert", caisse: id, limit: PAGE, offset });
    if (onglet === "remises")  return listRemises(id, offset);
    const { clotures } = await getClotures(id);
    return { items: clotures, total: clotures.length };
  };
  // The shared accounts have one number for the whole shop: sellers see what they hold, never the cash of the main till
  const [caisses, soldes, page] = await Promise.all([listCaisses(), id === null ? [] : listComptesVendeur(id), list()]);
  const caisse = caisses.find(c => c.id === id);
  if (!caisse) throw new CreanceError("Caisse introuvable.", 404);
  res.json({ caisse, soldes, ...page });
}));

router.post("/api/admin/finance/remises", guarded(hasOwnCaisse, async (req, res, session) => {
  const note = parseDescription(req.body?.note);
  if (note && note.length > 500) throw new CreanceError("Note trop longue (500 caractères maximum).");
  const id = await remettre({ id: session.id, nom: session.nom }, parseMontant(req.body?.montant), note);
  emitAdminEvent("finance");
  res.status(201).json({ ok: true, id });
}));

router.patch("/api/admin/finance/remises/:id", guarded(isAdmin, async (req, res, session) => {
  if (typeof req.body?.recu !== "boolean") throw new CreanceError("Réponse invalide.");
  await repondreRemise(Number(req.params.id), req.body.recu, { id: session.id, nom: session.nom });
  emitAdminEvent("finance");
  res.json({ ok: true });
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
  if (!isAdmin(session) && type !== "transfert" && type !== "depense") {
    throw new CreanceError("Vous pouvez seulement enregistrer une dépense ou un transfert.", 403);
  }
  // From the main till, or a shared account, to the till of a seller
  if (body.caisse_destination !== undefined && body.caisse_destination !== null) {
    if (!isAdmin(session)) throw new CreanceError("Seul un administrateur peut donner de l'argent à une caisse.", 403);
    const vendeur = Number(body.caisse_destination);
    if (type !== "transfert" || !Number.isInteger(vendeur) || vendeur <= 0) throw new CreanceError("Caisse invalide.");
    const montant = parseMontant(body.montant);
    const don = await donner({ id: session.id, nom: session.nom }, vendeur, {
      source: mode, montant, description: parseDescription(body.description), date_entree: body.date_entree,
    });
    res.locals.journal = { cible: `Caisse de ${don.nom}` };
    emitAdminEvent("finance");
    void notifier("caisse", {
      titre: "Argent reçu dans votre caisse", texte: `${formatPrice(montant)} en espèces, de la part de ${session.nom}.`,
      url: "/admin/finance", tag: `don-${don.id}`,
    }, undefined, p => p.compte === "staff" && p.id === vendeur);
    return res.status(201).json({ ok: true, id: don.id });
  }
  const destination = type === "transfert" ? parseMode(body.compte_destination) : null;
  if (destination === mode) throw new CreanceError("Les deux comptes du transfert doivent être différents.");
  if (!isAdmin(session) && destination) {
    const transfert = await transferer({ id: session.id, nom: session.nom }, {
      source: mode, destination, montant: parseMontant(body.montant), description: parseDescription(body.description), date_entree: body.date_entree,
    });
    emitAdminEvent("finance");
    return res.status(201).json({ ok: true, id: transfert });
  }
  // The shared accounts hold the money of everyone: a seller never spends more than there is
  if (!isAdmin(session) && mode !== "especes") {
    const depense = await depenserCompte({ id: session.id, nom: session.nom }, {
      source: mode, montant: parseMontant(body.montant), categorie: parseCategorie(body.categorie), description: parseDescription(body.description), date_entree: body.date_entree,
    });
    emitAdminEvent("finance");
    return res.status(201).json({ ok: true, id: depense });
  }
  const id = await createFinanceEntry({
    type, mode_paiement: mode, compte_destination: destination,
    categorie:   type === "depense" ? parseCategorie(body.categorie) : null,
    description: parseDescription(body.description),
    montant:     parseMontant(body.montant),
    date_entree: body.date_entree, admin_id: session.id, admin_nom: session.nom,
    caisse_id: ownCaisse(session),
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

router.get("/api/admin/finance/clotures", guarded(canUseCaisse, async (_req, res, session) => {
  res.json(await getClotures(ownCaisse(session)));
}));

router.post("/api/admin/finance/clotures", guarded(canUseCaisse, async (req, res, session) => {
  const caisse = ownCaisse(session);
  // A seller only counts cash
  const read = (value: unknown, label: string): Montants =>
    caisse === null ? parseMontants(value, label) : { ...emptyMontants(), especes: parseMontants({ ...emptyMontants(), ...(value as object) }, label).especes };
  const compte  = read(req.body?.compte, "Montant compté");
  const attendu = read(req.body?.attendu, "Montant attendu");
  if (CLOTURE_MODES.some(m => compte[m] < 0)) throw new CreanceError("Un montant compté ne peut pas être négatif.");
  const motif = String(req.body?.motif ?? "").trim();
  if (motif.length > 500) throw new CreanceError("Motif trop long (500 caractères maximum).");
  const id = await cloturer({ compte, attendu, motif }, { id: session.id, nom: session.nom }, caisse);
  emitAdminEvent("finance");
  res.status(201).json({ ok: true, id });
}));

// ── Corrections: admins only ──────────────────────────────────────────────

/** Without this, a sale could stay paid while its money has left the till. */
async function refuseVente(id: number): Promise<void> {
  if (await isVenteEntry(id)) throw new CreanceError("Ce paiement appartient à une vente. Corrigez-le depuis la vente.", 409);
}

router.patch("/api/admin/finance/:id", guarded(isAdmin, async (req, res) => {
  const body = req.body ?? {};
  await refuseVente(Number(req.params.id));
  if (await isRemiseEntry(Number(req.params.id))) throw new CreanceError("Une remise reçue ne se modifie pas. Supprimez-la pour l'annuler.", 409);
  if (await isDonEntry(Number(req.params.id))) throw new CreanceError("L'argent donné à un vendeur ne se modifie pas. Supprimez l'écriture puis refaites-la.", 409);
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
  await refuseVente(Number(req.params.id));
  await supprimerEcriture(Number(req.params.id));
  emitAdminEvent("finance");
  res.json({ ok: true });
}));

router.delete("/api/admin/finance", guarded(s => s.role === "super_admin", async (_req, res) => {
  await db.execute("TRUNCATE TABLE finance_entries");
  emitAdminEvent("finance");
  res.json({ ok: true });
}));

export default router;
