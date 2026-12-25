import express from "express";
import { handle, requireId } from "../../lib/handle";
import { parseComposants, parseMontant, parseText } from "../../lib/ventes-input";
import { getTousAccessoires } from "@/lib/accessoires";
import { CreanceError } from "@/lib/creances";
import { direPack, enregistrerPack, listPacks, supprimerPack, type PackSaisi } from "@/lib/packs";

// Packs of the shop. Who may call what is set in lib/admin-policy.ts.

const router = express.Router();

function parsePack(body: Record<string, unknown> = {}): PackSaisi {
  const nom = parseText(body.nom, 200), prix = parseMontant(body.prix, "Prix");
  if (!nom) throw new CreanceError("Donnez un nom au pack.");
  if (!Number.isInteger(prix) || prix < 1) throw new CreanceError("Le prix du pack est un nombre entier de francs.");
  return { nom, prix, actif: body.actif !== false, composants: parseComposants(body.composants) };
}

/** For the sale screen: what can be proposed on top of the products. */
router.get("/api/admin/ventes/complements", handle(async () => {
  const [packs, accessoires] = await Promise.all([listPacks({ actifs: true }), getTousAccessoires()]);
  return { packs, accessoires };
}));

router.get("/api/admin/packs", handle(async () => ({ items: await listPacks() })));

router.post("/api/admin/packs", handle(async (req, _session, res) => {
  const { apres } = await enregistrerPack(null, parsePack(req.body));
  res.locals.journal = { cible: apres.nom, details: direPack(null, apres) };
  return { id: apres.id };
}));

router.put("/api/admin/packs/:id", handle(async (req, _session, res) => {
  const { avant, apres } = await enregistrerPack(requireId(req.params.id), parsePack(req.body));
  res.locals.journal = { cible: apres.nom, details: direPack(avant, apres) };
}));

router.delete("/api/admin/packs/:id", handle(async (req, _session, res) => {
  const pack = await supprimerPack(requireId(req.params.id));
  res.locals.journal = { cible: pack.nom, details: direPack(null, pack) };
}));

export default router;
