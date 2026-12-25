import express from "express";
import { handle, requireId } from "../../lib/handle";
import { getAccessoires, listProduitsSimples, setAccessoires } from "@/lib/accessoires";
import { CreanceError } from "@/lib/creances";

// Accessories of a product. Who may call what is set in lib/admin-policy.ts.

const router = express.Router();

router.get("/api/admin/accessoires/produits", handle(async () => ({ items: await listProduitsSimples() })));

router.get("/api/admin/accessoires/:id", handle(async req => ({ items: await getAccessoires(requireId(req.params.id)) })));

router.put("/api/admin/accessoires/:id", handle(async (req, _session, res) => {
  if (!Array.isArray(req.body?.ids)) throw new CreanceError("Liste d'accessoires invalide.");
  const { avant, apres } = await setAccessoires(requireId(req.params.id), req.body.ids.map(requireId));
  const ajoutes = apres.filter(n => !avant.includes(n)), retires = avant.filter(n => !apres.includes(n));
  res.locals.journal = { details: [ajoutes.length && `Ajoutés : ${ajoutes.join(", ")}`, retires.length && `Retirés : ${retires.join(", ")}`].filter(Boolean) };
}));

export default router;
