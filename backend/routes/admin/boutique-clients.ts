import express from "express";
import { getSession } from "../../lib/auth";
import {
  listBoutiqueClients, countBoutiqueClients, createBoutiqueClient,
  updateBoutiqueClient, deleteBoutiqueClient,
  getBoutiqueClientById, getBoutiqueClientFactures,
  findBoutiqueClientIdByPhone, isSamePhone,
} from "@/lib/admin-db";
import { isAnniversaire } from "@/lib/clients-regles";

const router = express.Router();

/** Left out, empty, or a real day written "MM-DD". */
const validAnniversaire = (value: unknown) => value === undefined || value === null || value === "" || (typeof value === "string" && isAnniversaire(value));

router.get("/api/admin/boutique-clients", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });

  const page   = Math.max(1, Number(req.query.page ?? 1));
  const limit  = 30;
  const offset = (page - 1) * limit;
  const search = (req.query.q as string) ?? "";
  const filtre = ((req.query.filtre as string) ?? "tous") as "tous"|"debiteurs"|"dettes";

  try {
    const [clients, total] = await Promise.all([
      listBoutiqueClients(limit, offset, search, filtre),
      countBoutiqueClients(search, filtre),
    ]);
    res.json({ success: true, data: clients, total, page, limit });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("doesn't exist")) return res.json({ success: true, data: [], total: 0, page, limit, _migrationNeeded: true });
    res.status(500).json({ error: msg });
  }
});

router.get("/api/admin/boutique-clients/:id", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  try {
    const client = await getBoutiqueClientById(Number(req.params.id));
    if (!client) return res.status(404).json({ error: "Client introuvable." });
    const factures = await getBoutiqueClientFactures(client);
    res.json({ client, factures });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Erreur" });
  }
});

router.post("/api/admin/boutique-clients", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!req.body.nom?.trim()) return res.status(400).json({ error: "Nom requis." });
  if (!req.body.telephone?.trim()) return res.status(400).json({ error: "Téléphone requis." });
  if (!validAnniversaire(req.body.anniversaire)) return res.status(400).json({ error: "Date d'anniversaire invalide." });
  if (await findBoutiqueClientIdByPhone(req.body.telephone)) return res.status(400).json({ error: "Un client avec ce numéro existe déjà." });
  const id = await createBoutiqueClient(req.body);
  res.json({ success: true, id });
});

router.patch("/api/admin/boutique-clients/:id", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!validAnniversaire(req.body.anniversaire)) return res.status(400).json({ error: "Date d'anniversaire invalide." });
  if (req.body.telephone?.trim()) {
    const client = await getBoutiqueClientById(Number(req.params.id));
    if (!client) return res.status(404).json({ error: "Client introuvable." });
    // Only check a number that actually changes, so remaining duplicates stay editable.
    if (!isSamePhone(client.telephone, req.body.telephone) && await findBoutiqueClientIdByPhone(req.body.telephone)) {
      return res.status(400).json({ error: "Un client avec ce numéro existe déjà." });
    }
  }
  await updateBoutiqueClient(Number(req.params.id), req.body);
  res.json({ success: true });
});

router.delete("/api/admin/boutique-clients/:id", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  await deleteBoutiqueClient(Number(req.params.id));
  res.json({ success: true });
});

export default router;
