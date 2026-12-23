import express from "express";
import { getSession, isAdminRole } from "../../lib/auth";
import { getClientSettings, setSettings } from "@/lib/admin-db";

const router = express.Router();

router.get("/api/admin/settings", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!isAdminRole(session)) return res.status(403).json({ error: "Accès refusé." });
  res.json(await getClientSettings());
});

router.post("/api/admin/settings", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!isAdminRole(session)) return res.status(403).json({ error: "Accès refusé." });
  // The browser never receives the WhatsApp key: an empty one means "unchanged"
  const { wa_access_token: waToken, ...entries } = req.body ?? {};
  await setSettings(String(waToken ?? "").trim() ? { ...entries, wa_access_token: String(waToken).trim() } : entries);
  res.json({ ok: true });
});

export default router;
