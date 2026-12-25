import express from "express";
import { getSession } from "../../lib/auth";
import {
  listAdminCategories, createCategory, updateCategory, deleteCategory,
  listAdminMarques, createMarque, updateMarque, deleteMarque,
} from "@/lib/admin-db";

const router = express.Router();

/** Name and description sent by the form, or null without a name. */
function readFields(body: unknown): { nom: string; description: string } | null {
  const { nom, description } = (body ?? {}) as Record<string, unknown>;
  if (typeof nom !== "string" || !nom.trim()) return null;
  return { nom: nom.trim(), description: typeof description === "string" ? description.trim() : "" };
}

// ── Categories ────────────────────────────────────────────────────────────
router.get("/api/admin/categories", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  const categories = await listAdminCategories();
  res.json({ success: true, data: categories });
});

router.post("/api/admin/categories", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!["super_admin", "admin"].includes(session.role)) return res.status(403).json({ error: "Droits insuffisants." });
  const fields = readFields(req.body);
  if (!fields) return res.status(400).json({ error: "Nom requis." });
  const id = await createCategory(fields.nom, fields.description);
  res.json({ success: true, id });
});

router.patch("/api/admin/categories/:id", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  const fields = readFields(req.body);
  if (!fields) return res.status(400).json({ error: "Nom requis." });
  await updateCategory(Number(req.params.id), fields.nom, fields.description);
  res.json({ success: true });
});

router.delete("/api/admin/categories/:id", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  await deleteCategory(Number(req.params.id));
  res.json({ success: true });
});

// ── Marques ───────────────────────────────────────────────────────────────
router.get("/api/admin/marques", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  const marques = await listAdminMarques();
  res.json({ success: true, data: marques });
});

router.post("/api/admin/marques", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  const fields = readFields(req.body);
  if (!fields) return res.status(400).json({ error: "Nom requis." });
  const id = await createMarque(fields);
  res.json({ success: true, id });
});

router.patch("/api/admin/marques/:id", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  const fields = readFields(req.body);
  if (!fields) return res.status(400).json({ error: "Nom requis." });
  await updateMarque(Number(req.params.id), fields);
  res.json({ success: true });
});

router.delete("/api/admin/marques/:id", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  await deleteMarque(Number(req.params.id));
  res.json({ success: true });
});

export default router;
