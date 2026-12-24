import express from "express";
import { getSession, type AdminPayload } from "../../lib/auth";
import { emitAdminEvent } from "../../lib/admin-events";
import { actorOf, parseId, parseMontant, parseText } from "../../lib/ventes-input";
import { CreanceError } from "@/lib/creances";
import { getMessageObjectif, getObjectifs, marquerObjectifVu, setObjectif } from "@/lib/objectifs";
import { demanderRemise, getDemande, listDemandes, repondreDemande } from "@/lib/remises";
import { getFavoris } from "@/lib/vente-creation";
import { listAttente, mettreEnAttente, supprimerAttente } from "@/lib/ventes-attente";

// Tools of the sale page: shortcuts, held sales, discount agreements, goals.
// Who may call what is set in lib/admin-policy.ts.

const router = express.Router();

/** Answers with what `run` returns; every failure ends in a response, never in a crash. */
function handle(run: (req: express.Request, session: AdminPayload) => Promise<unknown>) {
  return async (req: express.Request, res: express.Response) => {
    try {
      const session = await getSession(req);
      if (!session) return res.status(401).json({ error: "Non autorisé." });
      res.json((await run(req, session)) ?? { ok: true });
    } catch (err) {
      if (err instanceof CreanceError) return res.status(err.status).json({ error: err.message });
      console.error("[ventes-outils]", err);
      res.status(500).json({ error: "Erreur serveur." });
    }
  };
}

function requireId(value: unknown): number {
  const id = parseId(value);
  if (!id) throw new CreanceError("Identifiant invalide.");
  return id;
}

router.get("/api/admin/ventes/favoris", handle(async () => ({ items: await getFavoris() })));

// ── Held sales ────────────────────────────────────────────────────────────
router.get("/api/admin/ventes/attente", handle(async () => ({ items: await listAttente() })));

router.post("/api/admin/ventes/attente", handle(async (req, session) => {
  const { id, client_nom, articles, total, contenu } = req.body ?? {};
  if (!contenu || typeof contenu !== "object" || JSON.stringify(contenu).length > 60_000) throw new CreanceError("Vente invalide.");
  await mettreEnAttente({
    id: parseId(id), client_nom: parseText(client_nom, 255) ?? "", articles: parseMontant(articles, "Nombre d'articles"),
    total: parseMontant(total, "Total"), contenu,
  }, actorOf(session));
}));

router.delete("/api/admin/ventes/attente/:id", handle(req => supprimerAttente(requireId(req.params.id))));

// ── Discount agreements ───────────────────────────────────────────────────
router.get("/api/admin/ventes/remises", handle(async () => ({ items: await listDemandes() })));

router.post("/api/admin/ventes/remises", handle(async (req, session) => {
  const motif = parseText(req.body?.motif, 500);
  if (!motif) throw new CreanceError("Indiquez le motif de la remise.");
  const sous_total = parseMontant(req.body.sous_total, "Sous-total");
  const remise     = parseMontant(req.body.remise, "Remise");
  if (remise <= 0 || remise > sous_total) throw new CreanceError("Remise invalide.");
  const id = await demanderRemise({ client_nom: parseText(req.body.client_nom, 255) ?? "", sous_total, remise, motif }, actorOf(session));
  emitAdminEvent("remise");
  return { id };
}));

router.get("/api/admin/ventes/remises/:id", handle((req, session) => getDemande(requireId(req.params.id), actorOf(session))));

router.patch("/api/admin/ventes/remises/:id", handle(async (req, session) => {
  if (typeof req.body?.accepter !== "boolean") throw new CreanceError("Réponse invalide.");
  await repondreDemande(requireId(req.params.id), req.body.accepter, actorOf(session));
  emitAdminEvent("remise");
}));

// ── Goals ─────────────────────────────────────────────────────────────────
function parseMois(value: unknown): string {
  if (typeof value !== "string" || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(value)) throw new CreanceError("Mois invalide.");
  return value;
}

router.get("/api/admin/ventes/objectifs", handle(async (req, session) => {
  const { id, compte, admin } = actorOf(session);
  return { items: await getObjectifs(parseMois(req.query.mois), admin || !id || !compte ? undefined : { id, compte }) };
}));

router.put("/api/admin/ventes/objectifs", handle(async req => {
  const { id, compte, mois, objectif, taux } = req.body ?? {};
  if (compte !== "admin" && compte !== "staff") throw new CreanceError("Vendeur invalide.");
  const percent = parseMontant(taux, "Commission");
  if (percent > 100) throw new CreanceError("La commission ne peut pas dépasser 100 %.");
  await setObjectif({ id: requireId(id), compte, mois: parseMois(mois), objectif: parseMontant(objectif, "Objectif"), taux: percent });
}));

/** The seller a session belongs to: a message is only ever read or closed by its own seller. */
function vendeurOf(session: AdminPayload) {
  const { id, compte } = actorOf(session);
  if (!id || !compte) throw new CreanceError("Compte invalide.", 403);
  return { id, compte };
}

router.get("/api/admin/ventes/objectifs/message", handle(async (_req, session) => (
  { message: await getMessageObjectif(vendeurOf(session)) }
)));

router.post("/api/admin/ventes/objectifs/message/vu", handle(async (req, session) => {
  const { depuis, objectif, taux } = req.body ?? {};
  await marquerObjectifVu(vendeurOf(session), {
    depuis: parseMois(depuis), objectif: parseMontant(objectif, "Objectif"), taux: parseMontant(taux, "Commission"),
  });
}));

export default router;
