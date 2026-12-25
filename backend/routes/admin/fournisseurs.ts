import express from "express";
import { getSession } from "../../lib/auth";
import { emitAdminEvent } from "../../lib/admin-events";
import {
  listFournisseurs, createFournisseur, updateFournisseur, deleteFournisseur,
  listAchats, countAchats, getAchatStats, createAchat, getAchatById,
  updateAchat, deleteAchat,
} from "@/lib/admin-db";
import { CreanceError } from "@/lib/creances";
import { lireReception, recevoirAchat, type Arrivage } from "@/lib/receptions";

const router = express.Router();

// ── Fournisseurs ──────────────────────────────────────────────────────────
router.get("/api/admin/fournisseurs", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  const fournisseurs = await listFournisseurs();
  res.json({ fournisseurs });
});

router.post("/api/admin/fournisseurs", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  try {
    const { nom, contact, telephone, email, adresse, note } = req.body;
    if (!nom?.trim()) return res.status(400).json({ error: "Le nom est obligatoire." });
    const id = await createFournisseur({ nom, contact, telephone, email, adresse, note });
    res.status(201).json({ ok: true, id });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Erreur serveur." });
  }
});

router.patch("/api/admin/fournisseurs/:id", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  try {
    await updateFournisseur(Number(req.params.id), req.body);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Erreur" });
  }
});

router.delete("/api/admin/fournisseurs/:id", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  await deleteFournisseur(Number(req.params.id));
  res.json({ ok: true });
});

// ── Achats ────────────────────────────────────────────────────────────────
router.get("/api/admin/achats", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  const page   = Math.max(1, Number(req.query.page) || 1);
  const limit  = 20;
  const offset = (page - 1) * limit;
  const [achats, total, stats] = await Promise.all([listAchats(limit, offset), countAchats(), getAchatStats()]);
  res.json({ achats, total, stats, page, limit });
});

router.post("/api/admin/achats", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  try {
    const { fournisseur_id, reference, date_achat, note, transport, items } = req.body;
    if (!date_achat)    return res.status(400).json({ error: "La date est obligatoire." });
    if (!items?.length) return res.status(400).json({ error: "Au moins un article est requis." });
    const id = await createAchat({ fournisseur_id: fournisseur_id ?? null, reference: reference || undefined, date_achat, note: note ?? null, transport: transport ?? null, items });
    emitAdminEvent("achat");
    res.status(201).json({ ok: true, id });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Erreur serveur." });
  }
});

const entier = (value: unknown) => Number.isInteger(value) && Number(value) >= 0 ? Number(value) : null;

function lireArrivages(value: unknown): Arrivage[] | null {
  if (!Array.isArray(value)) return null;
  const lignes = value.map((l: Record<string, unknown>) => ({ id: entier(l?.id), variant_id: Number(l?.variant_id) || null, recue: entier(l?.recue), abimee: entier(l?.abimee) }));
  return lignes.every(l => l.id !== null && l.recue !== null && l.abimee !== null) ? lignes as Arrivage[] : null;
}

router.get("/api/admin/achats/:id/reception", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  res.json({ lignes: await lireReception(Number(req.params.id)) });
});

router.get("/api/admin/achats/:id", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  const achat = await getAchatById(Number(req.params.id));
  if (!achat) return res.status(404).json({ error: "Achat introuvable." });
  res.json({ achat });
});

router.patch("/api/admin/achats/:id", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  try {
    const id = Number(req.params.id);
    if (req.body.action === "recevoir") {
      const lignes = lireArrivages(req.body.lignes);
      if (!lignes) return res.status(400).json({ error: "Une quantité reçue est invalide." });
      const { reference, details, termine } = await recevoirAchat(id, lignes, req.body.clore === true, Number(session.id));
      res.locals.journal = { cible: reference, details: [...details, termine ? "Réception terminée" : "Reçu en partie"] };
      emitAdminEvent("stock");
      emitAdminEvent("achat");
      return res.json({ ok: true, termine });
    }
    await updateAchat(id, req.body);
    emitAdminEvent("achat");
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof CreanceError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: err instanceof Error ? err.message : "Erreur" });
  }
});

router.delete("/api/admin/achats/:id", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  try {
    await deleteAchat(Number(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Erreur" });
  }
});

export default router;
