import express from "express";
import type { Request, Response } from "express";
import { getSession } from "../../lib/auth";
import type { AdminPayload } from "../../lib/auth";
import { emitAdminEvent } from "../../lib/admin-events";
import { sendWaTemplate, cleanPhone } from "../../lib/whatsapp";
import { hasPageAccess } from "@/lib/admin-permissions";
import { getSetting } from "@/lib/admin-db";
import {
  CreanceError, encaisser, getCreances, getDetteClient, getHistorique,
  parseEcheance, relancer, reporterEcheance,
} from "@/lib/creances";

const router = express.Router();

const MODES_PAIEMENT = ["especes", "mix_by_yas", "moov_money", "virement_bancaire"];

/** Checks the session and one of the given boutique permissions, and maps errors to responses. */
function guarded(permissions: string[], handler: (req: Request, res: Response, session: AdminPayload) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    const session = await getSession(req);
    if (!session) return res.status(401).json({ error: "Non autorisé." });
    const allowed = ["super_admin", "admin"].includes(session.role) ||
      permissions.some(p => hasPageAccess(session.role, session.permissions, "boutique", p));
    if (!allowed) return res.status(403).json({ error: "Accès refusé." });
    try {
      await handler(req, res, session);
    } catch (err) {
      if (err instanceof CreanceError) return res.status(err.status).json({ error: err.message });
      console.error("[creances]", err);
      res.status(500).json({ error: "Erreur serveur." });
    }
  };
}

function factureId(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new CreanceError("Facture invalide.");
  return id;
}

function amount(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new CreanceError(`${label} invalide.`);
  return value;
}

async function relanceTemplates() {
  const [rappel, retard, lang] = await Promise.all([
    getSetting("wa_relance_template_rappel"),
    getSetting("wa_relance_template_retard"),
    getSetting("wa_order_lang"),
  ]);
  return { rappel: rappel.trim(), retard: retard.trim(), lang: lang || "fr" };
}

router.get("/api/admin/creances", guarded(["creances"], async (_req, res) => {
  const [data, templates] = await Promise.all([getCreances(), relanceTemplates()]);
  res.json({
    ...data,
    // Without an approved template, the seller sends the message from their own WhatsApp.
    relances: data.relances.map(({ body_params: _params, ...r }) => ({
      ...r,
      lien: templates[r.kind] ? null : `https://wa.me/${cleanPhone(r.telephone)}?text=${encodeURIComponent(r.message)}`,
    })),
  });
}));

router.get("/api/admin/creances/client", guarded(["creances", "create_vente"], async (req, res) => {
  res.json(await getDetteClient(String(req.query.tel ?? "")));
}));

router.get("/api/admin/creances/:id/historique", guarded(["creances"], async (req, res) => {
  res.json({ items: await getHistorique(factureId(req)) });
}));

router.post("/api/admin/creances/:id/paiement", guarded(["add_paiement"], async (req, res, session) => {
  const { montant, mode_paiement, reste_attendu } = req.body ?? {};
  if (!MODES_PAIEMENT.includes(mode_paiement)) throw new CreanceError("Mode de paiement invalide.");
  const result = await encaisser(factureId(req), {
    montant:      amount(montant, "Montant"),
    mode:         mode_paiement,
    resteAttendu: amount(reste_attendu, "Reste à payer"),
  }, { id: session.id, nom: session.nom, compte: session.role === "staff" ? "staff" : "admin" });
  emitAdminEvent("vente");
  emitAdminEvent("finance");
  res.json({ ok: true, ...result });
}));

router.post("/api/admin/creances/:id/echeance", guarded(["creances"], async (req, res, session) => {
  await reporterEcheance(factureId(req), parseEcheance(req.body?.date_echeance), session);
  emitAdminEvent("creance");
  res.json({ ok: true });
}));

router.post("/api/admin/creances/:id/relance", guarded(["creances"], async (req, res, session) => {
  const { montant_attendu, canal } = req.body ?? {};
  if (canal !== "api" && canal !== "lien") throw new CreanceError("Canal invalide.");
  const templates = await relanceTemplates();
  try {
    await relancer(factureId(req), amount(montant_attendu, "Montant"), session, canal === "lien" ? null : async r => {
      const templateName = templates[r.kind];
      if (!templateName) return { success: false, error: "modèle WhatsApp non configuré" };
      return sendWaTemplate({
        to: r.telephone, templateName, languageCode: templates.lang, bodyParams: r.body_params,
      });
    });
  } finally {
    emitAdminEvent("creance");
  }
  res.json({ ok: true });
}));

export default router;
