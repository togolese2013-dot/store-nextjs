import express from "express";
import { getSession } from "../../lib/auth";
import { emitAdminEvent } from "../../lib/admin-events";
import {
  getProduitsWithStock, getStockMovements, getStockMovementCounts,
  createStockEntree, createStockSortie, createStockAjustement,
  createPendingStockMovement, listPendingStockMovements, approveStockMovement,
  ensureStockApprovalColumns, getStockDriftItems, getStockApprovalHistory,
  getSetting,
} from "@/lib/admin-db";

const router = express.Router();

router.get("/api/admin/stock/produits", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  try {
    const produits = await getProduitsWithStock();
    res.json({ produits });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Erreur" });
  }
});

router.get("/api/admin/stock/entrepots", (_req, res) => {
  res.json({ entrepots: [] });
});

router.get("/api/admin/stock/mouvements", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  try {
    const type   = (req.query.type as string) || undefined;
    const search = (req.query.q as string)    || undefined;
    const limit  = Math.min(100, Number(req.query.limit)  || 50);
    const offset = Math.max(0,   Number(req.query.offset) || 0);
    const [{ items, total }, counts] = await Promise.all([
      getStockMovements({ type: type as "entree"|"retrait"|"vente"|"sortie"|"tous"|"ajustement", search, limit, offset }),
      getStockMovementCounts(),
    ]);
    res.json({ items, total, counts });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Erreur" });
  }
});

router.get("/api/admin/stock/ecarts", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });

  try {
    await ensureStockApprovalColumns();
    const threshold = Number((await getSetting("stock_drift_alert_threshold")) || "5");
    const items = await getStockDriftItems();
    const risky = items.filter((item) => Math.abs(item.ecart) > 0);
    res.json({ items: risky, total: risky.length, alertThreshold: threshold });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Erreur" });
  }
});

router.get("/api/admin/stock/ecarts/export", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!['super_admin', 'admin'].includes(session.role)) {
    return res.status(403).json({ error: "Droits insuffisants." });
  }

  try {
    const items = await getStockDriftItems();
    const csvHeader = ["Produit", "Référence", "Stock actuel", "Dernière valeur", "Écart", "Dernier mouvement", "Date dernier mouvement"];
    const csvRows = items.map((item) => [
      item.nom_produit,
      item.reference ?? "",
      item.stock_actuel,
      item.stock_derniere_valeur,
      item.ecart,
      item.last_movement_type ?? "",
      item.last_movement_at ?? "",
    ].map((value) => `"${String(value).replace(/"/g, '""')}"`).join(","));

    const csv = [csvHeader.join(","), ...csvRows].join("\r\n");
    const filename = `ecarts_stock_${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send("\uFEFF" + csv);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Erreur" });
  }
});

router.get("/api/admin/stock/history", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!['super_admin', 'admin'].includes(session.role)) {
    return res.status(403).json({ error: "Droits insuffisants." });
  }

  try {
    const items = await getStockApprovalHistory(50);
    res.json({ items });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Erreur" });
  }
});

router.get("/api/admin/stock/pending", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!['super_admin', 'admin'].includes(session.role)) {
    return res.status(403).json({ error: "Droits insuffisants." });
  }

  try {
    await ensureStockApprovalColumns();
    const items = await listPendingStockMovements();
    res.json({ items });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Erreur" });
  }
});

router.post("/api/admin/stock/pending/:id/approve", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!['super_admin', 'admin'].includes(session.role)) {
    return res.status(403).json({ error: "Droits insuffisants." });
  }

  try {
    const { decision } = req.body ?? {};
    const id = Number(req.params.id);
    if (!id || !['approve', 'reject'].includes(decision)) {
      return res.status(400).json({ error: "Décision invalide." });
    }

    await ensureStockApprovalColumns();
    const result = await approveStockMovement(id, session.id, decision);
    emitAdminEvent("stock");
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Erreur" });
  }
});

const requiresAdminApproval = (role?: string) => !(role === 'super_admin' || role === 'admin');

async function processStockMutation(req: any, res: any, action: 'entree' | 'sortie' | 'ajustement') {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });

  try {
    const { produit_id, quantite, reference, note, motif, variant_id } = req.body;
    if (!produit_id || !quantite || Number(quantite) <= 0) {
      return res.status(400).json({ error: "produit_id et quantite (> 0) requis." });
    }

    const normalizedQty = Number(quantite);
    const baseData = {
      produit_id: Number(produit_id),
      quantite: normalizedQty,
      reference,
      note,
      user_id: session.id,
      ...(variant_id ? { variant_id: Number(variant_id) } : {}),
    };

    if (requiresAdminApproval(session.role)) {
      await ensureStockApprovalColumns();
      await createPendingStockMovement({
        ...baseData,
        type: action === 'ajustement' ? 'ajustement' : action === 'sortie' ? 'retrait' : 'entree',
      });
      emitAdminEvent("stock");
      return res.json({ ok: true, pending: true, message: "Mouvement enregistré et en attente d'approbation par un admin." });
    }

    if (action === 'entree') {
      await createStockEntree({
        ...baseData,
        approved_by: session.id,
      });
    } else if (action === 'sortie') {
      await createStockSortie({
        ...baseData,
        approved_by: session.id,
      });
    } else {
      if (!motif?.trim()) {
        return res.status(400).json({ error: "Un motif est requis pour un ajustement." });
      }
      await createStockAjustement({
        produit_id: Number(produit_id),
        quantite: Number(quantite),
        motif,
        user_id: session.id,
        approved_by: session.id,
        ...(variant_id ? { variant_id: Number(variant_id) } : {}),
      });
    }

    emitAdminEvent("stock");
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : "Erreur" });
  }
}

router.post("/api/admin/stock/entree", async (req, res) => {
  await processStockMutation(req, res, 'entree');
});

router.post("/api/admin/stock/sortie", async (req, res) => {
  await processStockMutation(req, res, 'sortie');
});

router.post("/api/admin/stock/ajustement", async (req, res) => {
  await processStockMutation(req, res, 'ajustement');
});

export default router;
