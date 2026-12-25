import express from "express";
import { emitAdminEvent } from "../../lib/admin-events";
import { handle, parseMois, personneOf, requireId } from "../../lib/handle";
import { actorOf, parseId, parseMontant, parseText } from "../../lib/ventes-input";
import { lireCoupon, normaliserCode } from "@/lib/coupons";
import { CreanceError } from "@/lib/creances";
import { formatPrice } from "@/lib/utils";
import { getMonObjectif, getObjectifs, setObjectif } from "@/lib/objectifs";
import { demanderRemise, getDemande, listDemandes, repondreDemande } from "@/lib/remises";
import { getFavoris } from "@/lib/vente-creation";
import { listAttente, mettreEnAttente, supprimerAttente } from "@/lib/ventes-attente";

// Tools of the sale page: shortcuts, held sales, discount agreements, goals.
// Who may call what is set in lib/admin-policy.ts.

const router = express.Router();

router.get("/api/admin/ventes/favoris", handle(async () => ({ items: await getFavoris() })));

/** Rules of a coupon typed by the seller. The sale checks it again, and only then counts the use. */
router.get("/api/admin/ventes/coupon", handle(async req => {
  const code = normaliserCode(req.query.code);
  if (!code) throw new CreanceError("Saisissez un code.");
  const { coupon, erreur } = await lireCoupon(code);
  if (!coupon) throw new CreanceError(erreur, 404);
  return { coupon };
}));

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
  emitAdminEvent("remise", { demande: `${session.nom} demande ${formatPrice(remise)} de remise : ${motif}`, auteur: personneOf(session) });
  return { id };
}));

router.get("/api/admin/ventes/remises/:id", handle((req, session) => getDemande(requireId(req.params.id), actorOf(session))));

router.patch("/api/admin/ventes/remises/:id", handle(async (req, session) => {
  if (typeof req.body?.accepter !== "boolean") throw new CreanceError("Réponse invalide.");
  await repondreDemande(requireId(req.params.id), req.body.accepter, actorOf(session));
  emitAdminEvent("remise");
}));

// ── Goals ─────────────────────────────────────────────────────────────────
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

/** For the notification: only ever the goal of the signed-in seller. */
router.get("/api/admin/ventes/objectifs/moi", handle(async (_req, session) => {
  const { id, compte } = actorOf(session);
  return { objectif: id && compte ? await getMonObjectif({ id, compte }) : null };
}));

export default router;
