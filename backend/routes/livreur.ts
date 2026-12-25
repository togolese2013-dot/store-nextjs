import express from "express";
import { getSession } from "../lib/auth";
import { getUtilisateurById, addOrderEvent, ensureOrderVente } from "@/lib/admin-db";
import { CreanceError } from "@/lib/creances";
import { changerStatut, reserverCommande } from "@/lib/commandes";
import { noterAction } from "@/lib/journal";
import { settleOrder, updateLivraison } from "@/lib/ventes";
import { emitAdminEvent } from "../lib/admin-events";
import { notifierActivite } from "../lib/notifications";
import { db } from "@/lib/db";
import type mysql from "mysql2/promise";

const router = express.Router();

type Contexte = NonNullable<Awaited<ReturnType<typeof requireLivreur>>>;

/** History of the actions; never stops a delivery. */
function noter({ session, member }: Contexte, action: "accept" | "deliver" | "fail", src: string, id: number, details: string[] = []): void {
  (async () => {
    const [[row]] = await db.execute<mysql.RowDataPacket[]>(`SELECT reference FROM ${src === "livraison" ? "livraisons_ventes" : "orders"} WHERE id = ?`, [id]);
    const compte = session.role === "staff" ? "staff" : "admin";
    const fait   = { domaine: "commandes", action: `livreur ${action}`, cible: row?.reference ?? null, details } as const;
    await noterAction({ ...fait, compte, auteur_id: member.id, auteur_nom: member.nom });
    await notifierActivite({ ...fait, auteur: { compte, id: member.id, nom: member.nom } });
  })().catch(err => console.error("[journal] driver", err));
}

async function requireLivreur(req: express.Request, res: express.Response) {
  const session = await getSession(req);
  if (!session) { res.status(401).json({ error: "Non autorisé." }); return null; }

  // Livreur from utilisateurs (role staff + poste Livreur)
  if (session.role === "staff") {
    const member = await getUtilisateurById(Number(session.id));
    if (!member || member.poste !== "Livreur") {
      res.status(403).json({ error: "Accès réservé aux livreurs." });
      return null;
    }
    return { session, member: { id: member.id, nom: member.nom } };
  }

  // Livreur from admin_users (role livreur)
  if (session.role === "livreur") {
    const { getAdminById } = await import("@/lib/admin-db");
    const admin = await getAdminById(Number(session.id));
    if (!admin || admin.poste !== "Livreur") {
      res.status(403).json({ error: "Accès réservé aux livreurs." });
      return null;
    }
    return { session, member: { id: admin.id, nom: admin.nom } };
  }

  res.status(403).json({ error: "Accès réservé aux livreurs." });
  return null;
}

// ── Profile ───────────────────────────────────────────────────────────────────
router.get("/api/livreur/profile", async (req, res) => {
  const ctx = await requireLivreur(req, res);
  if (!ctx) return;
  try {
    const member = await getUtilisateurById(ctx.member.id);
    if (member) {
      res.json({ nom: member.nom, telephone: member.telephone, numero_plaque: member.numero_plaque, poste: member.poste });
    } else {
      const { getAdminById } = await import("@/lib/admin-db");
      const admin = await getAdminById(ctx.member.id);
      res.json({ nom: admin?.nom ?? ctx.member.nom, telephone: admin?.telephone ?? null, numero_plaque: null, poste: "Livreur" });
    }
  } catch (err) {
    console.error("[livreur]", err); res.status(500).json({ error: "Erreur serveur." });
  }
});

// ── Stats ─────────────────────────────────────────────────────────────────────
router.get("/api/livreur/stats", async (req, res) => {
  const ctx = await requireLivreur(req, res);
  if (!ctx) return;
  const pool = db as mysql.Pool;
  const id   = ctx.member.id;

  async function q(sql: string, params: unknown[]): Promise<number> {
    try {
      const [[row]] = await pool.execute<mysql.RowDataPacket[]>(sql, params);
      return Number(row?.cnt ?? row?.gain ?? 0);
    } catch { return 0; }
  }

  try {
    const todayOrders    = await q(`SELECT COUNT(*) AS cnt FROM orders WHERE livreur_id = ? AND livraison_statut = 'livre' AND DATE(updated_at) = CURDATE()`, [id]);
    const todayLiv       = await q(`SELECT COUNT(*) AS cnt FROM livraisons_ventes WHERE livreur_id = ? AND statut = 'livre' AND DATE(livree_le) = CURDATE()`, [id]);
    const weekOrders     = await q(`SELECT COUNT(*) AS cnt FROM orders WHERE livreur_id = ? AND livraison_statut = 'livre' AND updated_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)`, [id]);
    const weekLiv        = await q(`SELECT COUNT(*) AS cnt FROM livraisons_ventes WHERE livreur_id = ? AND statut = 'livre' AND livree_le >= DATE_SUB(NOW(), INTERVAL 7 DAY)`, [id]);
    const totalOrders    = await q(`SELECT COUNT(*) AS cnt FROM orders WHERE livreur_id = ? AND livraison_statut = 'livre'`, [id]);
    const totalLiv       = await q(`SELECT COUNT(*) AS cnt FROM livraisons_ventes WHERE livreur_id = ? AND statut = 'livre'`, [id]);
    const enCoursOrders  = await q(`SELECT COUNT(*) AS cnt FROM orders WHERE livreur_id = ? AND livraison_statut = 'en_cours'`, [id]);
    const enCoursLiv     = await q(`SELECT COUNT(*) AS cnt FROM livraisons_ventes WHERE livreur_id = ? AND statut = 'acceptee'`, [id]);
    const assignedOrders = await q(`SELECT COUNT(*) AS cnt FROM orders WHERE livreur_id = ?`, [id]);
    const assignedLiv    = await q(`SELECT COUNT(*) AS cnt FROM livraisons_ventes WHERE livreur_id = ?`, [id]);
    const gainToday      = await q(`SELECT COALESCE(SUM(delivery_fee),0) AS gain FROM orders WHERE livreur_id = ? AND livraison_statut = 'livre' AND DATE(updated_at) = CURDATE()`, [id]);
    const gainWeek       = await q(`SELECT COALESCE(SUM(delivery_fee),0) AS gain FROM orders WHERE livreur_id = ? AND livraison_statut = 'livre' AND updated_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)`, [id]);
    const gainTotal      = await q(`SELECT COALESCE(SUM(delivery_fee),0) AS gain FROM orders WHERE livreur_id = ? AND livraison_statut = 'livre'`, [id]);

    const today    = todayOrders  + todayLiv;
    const week     = weekOrders   + weekLiv;
    const total    = totalOrders  + totalLiv;
    const enCours  = enCoursOrders + enCoursLiv;
    const assigned = assignedOrders + assignedLiv;
    const tauxReussite = assigned > 0 ? Math.round((total / assigned) * 100) : 0;

    res.json({ today, week, total, enCours, tauxReussite, gainToday, gainWeek, gainTotal });
  } catch (err) {
    console.error("[livreur]", err); res.status(500).json({ error: "Erreur serveur." });
  }
});

// ── Commandes disponibles (orders + livraisons_ventes) ────────────────────────
router.get("/api/livreur/orders/available", async (req, res) => {
  const ctx = await requireLivreur(req, res);
  if (!ctx) return;
  const pool = db as mysql.Pool;
  try {
    const [orderRows] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT id, reference, nom, telephone, adresse, zone_livraison, delivery_fee, total,
              created_at, lien_localisation, 'order' AS source
       FROM orders
       WHERE status = 'confirmed' AND livreur_id IS NULL
       ORDER BY created_at ASC`
    );
    const [livRows] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT lv.id, lv.reference, lv.client_nom AS nom, lv.client_tel AS telephone,
              lv.adresse, '' AS zone_livraison, 0 AS delivery_fee,
              COALESCE(f.total, 0) AS total,
              lv.created_at, lv.lien_localisation, 'livraison' AS source
       FROM livraisons_ventes lv
       LEFT JOIN factures f ON f.id = lv.facture_id
       WHERE lv.statut = 'en_attente' AND lv.livreur_id IS NULL AND lv.order_id IS NULL
       ORDER BY lv.created_at ASC`
    );
    const data = [...orderRows, ...livRows].sort((a, b) =>
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
    );
    res.json({ success: true, data });
  } catch (err) {
    console.error("[livreur]", err); res.status(500).json({ error: "Erreur serveur." });
  }
});

// ── Mes livraisons en cours ───────────────────────────────────────────────────
router.get("/api/livreur/orders/mine", async (req, res) => {
  const ctx = await requireLivreur(req, res);
  if (!ctx) return;
  const pool = db as mysql.Pool;
  try {
    const [orderRows] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT id, reference, nom, telephone, adresse, zone_livraison, delivery_fee, total,
              created_at, lien_localisation, 'order' AS source
       FROM orders
       WHERE livreur_id = ? AND livraison_statut = 'en_cours'
       ORDER BY created_at ASC`,
      [ctx.member.id]
    );
    const [livRows] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT lv.id, lv.reference, lv.client_nom AS nom, lv.client_tel AS telephone,
              lv.adresse, '' AS zone_livraison, 0 AS delivery_fee,
              COALESCE(f.total, 0) AS total,
              lv.created_at, lv.lien_localisation, 'livraison' AS source
       FROM livraisons_ventes lv
       LEFT JOIN factures f ON f.id = lv.facture_id
       WHERE lv.livreur_id = ? AND lv.statut = 'acceptee' AND lv.order_id IS NULL
       ORDER BY lv.created_at ASC`,
      [ctx.member.id]
    );
    const data = [...orderRows, ...livRows].sort((a, b) =>
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
    );
    res.json({ success: true, data });
  } catch (err) {
    console.error("[livreur]", err); res.status(500).json({ error: "Erreur serveur." });
  }
});

// ── Historique ────────────────────────────────────────────────────────────────
router.get("/api/livreur/orders/history", async (req, res) => {
  const ctx = await requireLivreur(req, res);
  if (!ctx) return;
  const pool  = db as mysql.Pool;
  const limit = Math.min(50, Math.max(1, Number(req.query.limit ?? 20)));
  try {
    const [orderRows] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT id, reference, nom, telephone, adresse, zone_livraison, delivery_fee, total,
              created_at, livraison_statut, livraison_note, 'order' AS source
       FROM orders
       WHERE livreur_id = ? AND livraison_statut IN ('livre', 'echec')
       ORDER BY created_at DESC LIMIT ${limit}`,
      [ctx.member.id]
    );
    const [livRows] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT lv.id, lv.reference, lv.client_nom AS nom, lv.client_tel AS telephone,
              lv.adresse, '' AS zone_livraison, 0 AS delivery_fee,
              COALESCE(f.total, 0) AS total,
              lv.created_at, lv.statut AS livraison_statut,
              COALESCE(lv.note, '') AS livraison_note,
              'livraison' AS source
       FROM livraisons_ventes lv
       LEFT JOIN factures f ON f.id = lv.facture_id
       WHERE lv.livreur_id = ? AND lv.statut IN ('livre', 'echoue') AND lv.order_id IS NULL
       ORDER BY lv.created_at DESC LIMIT ${limit}`,
      [ctx.member.id]
    );
    const data = [...orderRows, ...livRows]
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, limit);
    res.json({ success: true, data });
  } catch (err) {
    console.error("[livreur]", err); res.status(500).json({ error: "Erreur serveur." });
  }
});

// ── Accepter une livraison ────────────────────────────────────────────────────
router.patch("/api/livreur/orders/:id/accept", async (req, res) => {
  const ctx = await requireLivreur(req, res);
  if (!ctx) return;
  const pool    = db as mysql.Pool;
  const entityId = Number(req.params.id);
  const src      = req.query.src as string;

  try {
    if (src === "livraison") {
      const [[row]] = await pool.execute<mysql.RowDataPacket[]>(
        "SELECT id, statut, livreur_id FROM livraisons_ventes WHERE id = ? LIMIT 1", [entityId]
      );
      if (!row) return res.status(404).json({ error: "Livraison introuvable." });
      if (row.statut !== "en_attente" || row.livreur_id != null) {
        return res.status(409).json({ error: "Cette livraison n'est plus disponible." });
      }
      await pool.execute(
        "UPDATE livraisons_ventes SET statut = 'acceptee', livreur_id = ?, livreur = ? WHERE id = ?",
        [ctx.member.id, ctx.member.nom, entityId]
      );
    } else {
      const [[order]] = await pool.execute<mysql.RowDataPacket[]>(
        "SELECT id, status, livreur_id, delivery_fee FROM orders WHERE id = ? LIMIT 1", [entityId]
      );
      if (!order) return res.status(404).json({ error: "Commande introuvable." });
      if (order.status !== "confirmed" || order.livreur_id != null) {
        return res.status(409).json({ error: "Cette livraison n'est plus disponible." });
      }
      await pool.execute(
        "UPDATE orders SET livreur_id = ?, livraison_statut = 'en_cours', status = 'shipped' WHERE id = ?",
        [ctx.member.id, entityId]
      );
      await addOrderEvent(entityId, "shipped", `Pris en charge par ${ctx.member.nom}`, ctx.member.nom);
      // Sync linked livraisons_ventes so BOUTIQUE table reflects livreur + status
      await pool.execute(
        `UPDATE livraisons_ventes SET statut = 'acceptee', livreur_id = ?, livreur = ?, montant_livraison = ?
         WHERE order_id = ?`,
        [ctx.member.id, ctx.member.nom, Number(order.delivery_fee ?? 0), entityId]
      ).catch(() => {});
    }
    noter(ctx, "accept", src, entityId);
    res.json({ ok: true });
  } catch (err) {
    console.error("[livreur]", err); res.status(500).json({ error: "Erreur serveur." });
  }
});

// ── Confirmer la livraison ────────────────────────────────────────────────────
router.patch("/api/livreur/orders/:id/deliver", async (req, res) => {
  const ctx = await requireLivreur(req, res);
  if (!ctx) return;
  const pool     = db as mysql.Pool;
  const entityId = Number(req.params.id);
  const src      = req.query.src as string;

  try {
    if (src === "livraison") {
      const [[row]] = await pool.execute<mysql.RowDataPacket[]>(
        "SELECT id, livreur_id FROM livraisons_ventes WHERE id = ? LIMIT 1", [entityId]
      );
      if (!row) return res.status(404).json({ error: "Livraison introuvable." });
      if (Number(row.livreur_id) !== ctx.member.id) {
        return res.status(403).json({ error: "Cette livraison ne vous est pas assignée." });
      }
      // Marks the sale as paid and feeds the cash register in the same transaction
      await updateLivraison(entityId, { statut: "livre" }, ctx.member, true);
      emitAdminEvent("vente");
    } else {
      const [[order]] = await pool.execute<mysql.RowDataPacket[]>(
        "SELECT id, livreur_id FROM orders WHERE id = ? LIMIT 1", [entityId]
      );
      if (!order) return res.status(404).json({ error: "Commande introuvable." });
      if (Number(order.livreur_id) !== ctx.member.id) {
        return res.status(403).json({ error: "Cette livraison ne vous est pas assignée." });
      }
      // Settled first: if it fails, the order stays to deliver and the driver can retry
      await reserverCommande(entityId);
      await ensureOrderVente(entityId, { id: ctx.member.id, nom: ctx.member.nom });
      await settleOrder(entityId, { nom: ctx.member.nom });
      // Mark order as delivered + paid
      await pool.execute(
        "UPDATE orders SET livraison_statut = 'livre', statut_paiement = 'paye_total' WHERE id = ?",
        [entityId]
      );
      await changerStatut(entityId, "delivered");
      emitAdminEvent("finance");
      emitAdminEvent("vente");
      emitAdminEvent("stock");
      emitAdminEvent("commande");
      await addOrderEvent(entityId, "delivered", `Livré par ${ctx.member.nom}`, ctx.member.nom);
      // Sync livraisons_ventes
      await pool.execute(
        "UPDATE livraisons_ventes SET statut = 'livre', livree_le = NOW() WHERE order_id = ?",
        [entityId]
      ).catch(() => {});
    }
    noter(ctx, "deliver", src, entityId);
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof CreanceError) return res.status(err.status).json({ error: err.message });
    console.error("[livreur]", err); res.status(500).json({ error: "Erreur serveur." });
  }
});

// ── Colis non livré ───────────────────────────────────────────────────────────
router.patch("/api/livreur/orders/:id/fail", async (req, res) => {
  const ctx = await requireLivreur(req, res);
  if (!ctx) return;
  const pool     = db as mysql.Pool;
  const entityId = Number(req.params.id);
  const src      = req.query.src as string;
  const note     = String(req.body.note ?? "").trim() || "Tentative de livraison échouée";

  try {
    if (src === "livraison") {
      const [[row]] = await pool.execute<mysql.RowDataPacket[]>(
        "SELECT id, livreur_id FROM livraisons_ventes WHERE id = ? LIMIT 1", [entityId]
      );
      if (!row) return res.status(404).json({ error: "Livraison introuvable." });
      if (Number(row.livreur_id) !== ctx.member.id) {
        return res.status(403).json({ error: "Cette livraison ne vous est pas assignée." });
      }
      // Return to en_attente so another livreur can take it
      await pool.execute(
        "UPDATE livraisons_ventes SET statut = 'en_attente', livreur_id = NULL, livreur = NULL, note = ? WHERE id = ?",
        [note, entityId]
      );
    } else {
      const [[order]] = await pool.execute<mysql.RowDataPacket[]>(
        "SELECT id, livreur_id FROM orders WHERE id = ? LIMIT 1", [entityId]
      );
      if (!order) return res.status(404).json({ error: "Commande introuvable." });
      if (Number(order.livreur_id) !== ctx.member.id) {
        return res.status(403).json({ error: "Cette livraison ne vous est pas assignée." });
      }
      await pool.execute(
        "UPDATE orders SET livraison_statut = 'echec', livraison_note = ?, status = 'confirmed', livreur_id = NULL WHERE id = ?",
        [note, entityId]
      );
      await addOrderEvent(entityId, "confirmed", `Tentative échouée par ${ctx.member.nom} — ${note}`, ctx.member.nom);
      // Sync linked livraisons_ventes — return to en_attente for reassignment
      await pool.execute(
        "UPDATE livraisons_ventes SET statut = 'en_attente', livreur_id = NULL, livreur = NULL, note = ? WHERE order_id = ?",
        [note, entityId]
      ).catch(() => {});
    }
    noter(ctx, "fail", src, entityId, [note]);
    res.json({ ok: true });
  } catch (err) {
    console.error("[livreur]", err); res.status(500).json({ error: "Erreur serveur." });
  }
});

export default router;
