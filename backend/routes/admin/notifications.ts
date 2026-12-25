import express from "express";
import { isAllowed } from "@/lib/admin-access";
import { CreanceError } from "@/lib/creances";
import { isTypeNotification, NOTIFICATIONS, type TypeNotification } from "@/lib/notifications-regles";
import { handle, personneOf } from "../../lib/handle";
import { choisir, clePublique, essayer, lireCoupees, noterAppareil, retirerAppareil } from "../../lib/notifications";

// Own devices and choices only. The right to each notification is checked again when it is sent.

const router = express.Router();

router.get("/api/admin/notifications", handle(async (_req, session) => {
  const coupees = await lireCoupees(personneOf(session));
  return {
    cle:   clePublique,
    types: (Object.keys(NOTIFICATIONS) as TypeNotification[])
      .filter(type => isAllowed(session, NOTIFICATIONS[type].rule))
      .map(type => ({ type, label: NOTIFICATIONS[type].label, recevoir: !coupees.includes(type) })),
  };
}));

router.put("/api/admin/notifications", handle(async (req, session) => {
  const { type, recevoir } = req.body ?? {};
  if (!isTypeNotification(type) || typeof recevoir !== "boolean") throw new CreanceError("Choix invalide.");
  await choisir(personneOf(session), type, recevoir);
}));

router.post("/api/admin/notifications/appareil", handle(async (req, session) => {
  if (!clePublique) throw new CreanceError("Les notifications ne sont pas encore configurées sur le serveur.", 503);
  return { actif: await noterAppareil(personneOf(session), req.body?.abonnement, req.body?.demande === true) };
}));

router.delete("/api/admin/notifications/appareil", handle((req, session) => retirerAppareil(personneOf(session), req.body?.endpoint)));

router.post("/api/admin/notifications/essai", handle(async (_req, session) => {
  if (!await essayer(personneOf(session))) throw new CreanceError("La notification n'est pas partie. Désactivez puis réactivez cet appareil.", 502);
}));

export default router;
