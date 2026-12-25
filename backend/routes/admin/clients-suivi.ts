import express from "express";
import type { Request, Response } from "express";
import { getSession, type AdminPayload } from "../../lib/auth";
import { parseId, parseText } from "../../lib/ventes-input";
import { PERIODES, type Periode } from "@/lib/clients-regles";
import { getSegmentation } from "@/lib/clients-suivi";
import { CreanceError } from "@/lib/creances";
import { ajusterPoints, getHistoriquePoints, getSoldeClient, getSoldeParTelephone } from "@/lib/fidelite";
import { getRelancesClients, noterRelance } from "@/lib/relances-clients";

// Segments, loyalty points and messages to clients. The rights are in backend/lib/admin-policy.ts.
const router = express.Router();

/** Signed-in account, and errors turned into answers. */
function signedIn(handler: (req: Request, res: Response, session: AdminPayload) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    try {
      const session = await getSession(req);
      if (!session) return res.status(401).json({ error: "Non autorisé." });
      await handler(req, res, session);
    } catch (err) {
      if (err instanceof CreanceError) return res.status(err.status).json({ error: err.message });
      console.error("[clients-suivi]", err);
      res.status(500).json({ error: "Erreur serveur." });
    }
  };
}

function clientId(value: unknown): number {
  const id = parseId(value);
  if (!id) throw new CreanceError("Client invalide.");
  return id;
}

router.get("/api/admin/boutique-segmentation", signedIn(async (req, res) => {
  const periode = (req.query.periode ?? "toujours") as Periode;
  if (!PERIODES.some(p => p.key === periode)) throw new CreanceError("Période invalide.");
  res.json(await getSegmentation(periode, req.query.tri === "achats" ? "achats" : "montant"));
}));

// ─── Loyalty points ───────────────────────────────────────────────────────────

router.get("/api/admin/fidelite/client", signedIn(async (req, res) => {
  res.json({ points: await getSoldeParTelephone(String(req.query.tel ?? "")) });
}));

router.get("/api/admin/fidelite/:id/historique", signedIn(async (req, res) => {
  const id = clientId(req.params.id);
  const [solde, mouvements] = await Promise.all([getSoldeClient(id), getHistoriquePoints(id)]);
  res.json({ ...solde, mouvements });
}));

router.post("/api/admin/fidelite/:id/ajustement", signedIn(async (req, res, session) => {
  const points = req.body?.points;
  if (!Number.isSafeInteger(points) || points === 0 || Math.abs(points) > 1_000_000) throw new CreanceError("Nombre de points invalide.");
  const motif = parseText(req.body.motif, 255);
  if (!motif) throw new CreanceError("Le motif est obligatoire.");
  await ajusterPoints(clientId(req.params.id), points, motif, session.nom);
  res.json({ ok: true });
}));

// ─── Clients to contact ───────────────────────────────────────────────────────

router.get("/api/admin/relances-clients", signedIn(async (_req, res) => {
  res.json(await getRelancesClients());
}));

router.post("/api/admin/relances-clients", signedIn(async (req, res, session) => {
  const type = req.body?.type;
  if (type !== "anniversaire" && type !== "inactif") throw new CreanceError("Type de relance invalide.");
  await noterRelance(clientId(req.body.client_id), type, session.nom);
  res.json({ ok: true });
}));

export default router;
