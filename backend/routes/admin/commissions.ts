import express from "express";
import { handle, parseMois, requireId } from "../../lib/handle";
import { actorOf, parseMontant } from "../../lib/ventes-input";
import { annulerValidation, getCommissionsCommerciaux, payerCommission, validerCommission, type LigneCommission } from "@/lib/commissions";
import { CreanceError } from "@/lib/creances";
import { getObjectifs } from "@/lib/objectifs";

// Commissions at the end of the month, for administrators (lib/admin-policy.ts). The amounts
// shown come from /ventes/objectifs (sellers) and /commerciaux/commissions (representatives).

const router  = express.Router();
const francs  = (n: number) => `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} FCFA`;
const dire    = (p: { mois: string; montant: number }) => [`Mois : ${p.mois.split("-").reverse().join("/")}`, `Montant : ${francs(p.montant)}`];

router.post("/api/admin/commissions/valider", handle(async (req, session, res) => {
  const { type, compte } = req.body ?? {};
  const id = requireId(req.body?.id), mois = parseMois(req.body?.mois), montant = parseMontant(req.body?.montant, "Montant");
  let ligne: LigneCommission | undefined;
  if (type === "commercial") ligne = (await getCommissionsCommerciaux(mois)).find(c => c.id === id);
  else if (type === "vendeur" && (compte === "admin" || compte === "staff")) ligne = (await getObjectifs(mois, { id, compte }))[0]?.commission;
  else throw new CreanceError("Commission invalide.");
  await validerCommission(ligne, mois, montant, actorOf(session).nom);
  res.locals.journal = { cible: ligne?.nom, details: dire({ mois, montant }) };
}));

router.post("/api/admin/commissions/:id/payer", handle(async (req, session, res) => {
  const periode = await payerCommission(requireId(req.params.id), actorOf(session).nom);
  res.locals.journal = { cible: periode.nom, details: dire(periode) };
}));

router.delete("/api/admin/commissions/:id", handle(async (req, _session, res) => {
  const periode = await annulerValidation(requireId(req.params.id));
  res.locals.journal = { cible: periode.nom, details: dire(periode) };
}));

export default router;
