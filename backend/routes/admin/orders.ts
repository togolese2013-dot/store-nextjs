import express from "express";
import { getSession, sessionCan } from "../../lib/auth";
import { emitAdminEvent } from "../../lib/admin-events";
import { personneOf } from "../../lib/handle";
import { sendWaDeliveryConfirmation } from "../../lib/whatsapp";
import { db } from "@/lib/db";
import type mysql from "mysql2/promise";
import {
  listOrders, countOrders, addOrderEvent,
  updateOrderFields, getOrderById, ensureOrderVente, invalidateVentesStats,
} from "@/lib/admin-db";
import { changerArticles, changerStatut, creerCommande, reserverCommande } from "@/lib/commandes";
import { CreanceError } from "@/lib/creances";
import { isOrigine } from "@/lib/origines";
import { settleOrder, supprimerCommande } from "@/lib/ventes";

let _paymentColReady = false;
async function ensurePaymentColumn() {
  if (_paymentColReady) return;
  try {
    await (db as mysql.Pool).execute(
      "ALTER TABLE orders ADD COLUMN statut_paiement VARCHAR(50) NULL DEFAULT 'non_paye'"
    );
  } catch (err: unknown) {
    if ((err as { code?: string }).code !== "ER_DUP_FIELDNAME") throw err;
  }
  _paymentColReady = true;
}

/** The stock movements only know the accounts of the administrators. */
const adminId = (session: { id: unknown; role: string }) => session.role === "staff" ? null : Number(session.id) || null;

/** Articles as they are kept: the product is always known by `id`. null when one is invalid. */
function lireItems(value: unknown) {
  if (!Array.isArray(value) || value.length === 0) return null;
  const items = value.map((i: Record<string, unknown>) => {
    const qty = Number(i.qty), prix = Number(i.prix_unitaire);
    const id  = Number(i.id ?? i.produit_id ?? i.product_id) || null;
    const variantId = Number(i.variantId ?? i.variant_id) || null;
    return {
      ...(id ? { id } : {}), ...(variantId ? { variantId } : {}),
      nom: String(i.nom ?? "").slice(0, 255), reference: String(i.reference ?? "").slice(0, 100), qty, prix_unitaire: prix, total: qty * prix,
    };
  });
  return items.every(i => i.nom && Number.isInteger(i.qty) && i.qty > 0 && Number.isFinite(i.prix_unitaire) && i.prix_unitaire >= 0) ? items : null;
}

const router = express.Router();

router.get("/api/admin/orders", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  const page   = Math.max(1, Number(req.query.page ?? 1));
  const limit  = Math.min(100, Math.max(1, Number(req.query.limit ?? 25)));
  const offset = (page - 1) * limit;
  const [orders, total] = await Promise.all([listOrders(limit, offset), countOrders()]);
  res.json({ success: true, data: orders, total, page, limit });
});

router.post("/api/admin/orders", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  const { nom, telephone, adresse, zone_livraison, delivery_fee, note, lien_localisation, origine } = req.body;
  if (!telephone?.trim() || !req.body.items?.length) {
    return res.status(400).json({ error: "Téléphone et articles requis." });
  }
  if (!isOrigine(origine)) return res.status(400).json({ error: "Choisissez l'origine de la commande." });
  const items = lireItems(req.body.items);
  if (!items) return res.status(400).json({ error: "Un article est invalide." });
  const subtotal = items.reduce((s, i) => s + i.total, 0);
  const total    = subtotal + Number(delivery_fee ?? 0);
  let id: number, reference: string;
  try {
    ({ id, reference } = await creerCommande({
      nom: nom ?? "", telephone, adresse: adresse ?? "", zone_livraison: zone_livraison ?? "", delivery_fee: Number(delivery_fee ?? 0), note: note ?? "", items, subtotal, total, origine,
    }, adminId(session)));
  } catch (err) {
    if (err instanceof CreanceError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
  if (lien_localisation) await updateOrderFields(id, { lien_localisation: String(lien_localisation).slice(0, 500) });
  await addOrderEvent(id, "pending", "Commande créée par l'admin", session.nom);

  const [rows] = await (db as mysql.Pool).execute<mysql.RowDataPacket[]>(
    "SELECT created_at FROM orders WHERE id = ? LIMIT 1", [id]
  );
  emitAdminEvent("commande", {
    id,
    reference,
    nom:        nom                 ?? "",
    total,
    created_at: String(rows[0]?.created_at ?? new Date().toISOString().slice(0, 19).replace("T", " ")),
    auteur:     personneOf(session),
  });
  res.json({ success: true, id });
});

router.get("/api/admin/orders/clients-search", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  const q = ((req.query.q as string) ?? "").trim();
  if (!q || q.length < 2) return res.json({ data: [] });
  try {
    const [rows] = await (db as mysql.Pool).query<mysql.RowDataPacket[]>(
      `SELECT nom, telephone, adresse
       FROM orders
       WHERE nom LIKE ? OR telephone LIKE ?
       GROUP BY nom, telephone, adresse
       ORDER BY MAX(created_at) DESC
       LIMIT 8`,
      [`%${q}%`, `%${q}%`]
    );
    res.json({ data: rows });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Erreur" });
  }
});

router.get("/api/admin/orders/:id", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  const order = await getOrderById(Number(req.params.id));
  if (!order) return res.status(404).json({ error: "Commande introuvable." });
  res.json({ success: true, data: order });
});

router.patch("/api/admin/orders/:id", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  const id = Number(req.params.id);

  // From the sales screen, people without the orders right may only confirm a delivery
  const onlyDelivers = req.body.status === "delivered" && req.body.field === undefined;
  if (!sessionCan(session, "store", "orders") && !(onlyDelivers && sessionCan(session, "boutique", "add_paiement"))) {
    return res.status(403).json({ error: "Accès refusé." });
  }
  if (!(await getOrderById(id))) return res.status(404).json({ error: "Commande introuvable." });

  /* ── Status change ── */
  if (req.body.status !== undefined && req.body.field !== "update") {
    const { status, note } = req.body;
    const actor = { id: typeof session.id === "number" ? session.id : undefined, nom: session.nom };
    const isDelivery = ["delivered", "livree", "livrée", "livre", "livré"].includes(String(status));
    if (isDelivery) {
      // Settled first: if it fails, the order stays to deliver and the admin can retry
      try {
        await reserverCommande(id, adminId(session));
        await ensureOrderVente(id, actor);
        await settleOrder(id, actor);
      } catch (e) {
        if (e instanceof CreanceError) return res.status(e.status).json({ error: e.message });
        console.error("[orders] settleOrder failed:", e);
        return res.status(500).json({ error: "La caisse n'a pas pu être mise à jour : livraison non validée. Réessayez." });
      }
    }
    try {
      await changerStatut(id, status, adminId(session));
    } catch (e) {
      if (e instanceof CreanceError) return res.status(e.status).json({ error: e.message });
      throw e;
    }
    await addOrderEvent(id, status, note ?? "", session.nom);

    /* PAUSE LIVRAISON — livraison auto désactivée, gestion locale uniquement
    if (String(status) === "confirmed") {
      try {
        const [[orderRow]] = await (db as mysql.Pool).execute<mysql.RowDataPacket[]>(
          "SELECT id, reference, nom, telephone, adresse, zone_livraison, lien_localisation FROM orders WHERE id = ? LIMIT 1",
          [id]
        );
        if (orderRow) {
          const [[existing]] = await (db as mysql.Pool).execute<mysql.RowDataPacket[]>(
            "SELECT id FROM livraisons_ventes WHERE order_id = ? LIMIT 1", [id]
          );
          if (!existing) {
            const livRef = `LV-${orderRow.reference}`;
            await (db as mysql.Pool).execute(
              `INSERT IGNORE INTO livraisons_ventes
                 (reference, facture_id, client_nom, client_tel, adresse, contact_livraison,
                  lien_localisation, statut, note, order_id)
               VALUES (?, NULL, ?, ?, ?, ?, ?, 'en_attente', NULL, ?)`,
              [
                livRef,
                orderRow.nom        ?? null,
                orderRow.telephone  ?? null,
                orderRow.adresse    ?? null,
                orderRow.telephone  ?? null,
                orderRow.lien_localisation ?? null,
                id,
              ]
            );
          }
        }
      } catch (e) {
        console.error("[orders] livraison creation failed:", e);
      }
    }
    */

    // Create/sync facture at any status change — first admin to confirm = vendeur
    await ensureOrderVente(id, actor).catch(e => console.error("[orders] ensureOrderVente failed:", e));

    if (isDelivery) {
      emitAdminEvent("finance");
      emitAdminEvent("vente");
      // WhatsApp delivery confirmation
      const [[orderRow]] = await (db as mysql.Pool).execute<mysql.RowDataPacket[]>(
        "SELECT nom, telephone, reference, items, zone_livraison, delivery_fee, total FROM orders WHERE id = ? LIMIT 1",
        [id]
      );
      if (orderRow) {
        sendWaDeliveryConfirmation({
          nom:            orderRow.nom,
          telephone:      orderRow.telephone,
          reference:      orderRow.reference,
          items:          orderRow.items,
          zone_livraison: orderRow.zone_livraison,
          delivery_fee:   Number(orderRow.delivery_fee ?? 0),
          total:          Number(orderRow.total ?? 0),
        }).catch(() => {});
      }
    }
    emitAdminEvent("stock");
    emitAdminEvent("commande");
    return res.json({ ok: true });
  }

  /* ── Payment status ── */
  if (req.body.field === "payment") {
    await ensurePaymentColumn();
    const { payment_status } = req.body;
    await updateOrderFields(id, { statut_paiement: payment_status });
    // Sync linked boutique facture
    const [[orderRow]] = await (db as mysql.Pool).execute<mysql.RowDataPacket[]>(
      "SELECT vente_facture_id FROM orders WHERE id = ? LIMIT 1", [id]
    );
    if (orderRow?.vente_facture_id) {
      const facturePaiement = payment_status === "paye" ? "paye_total" : payment_status;
      await (db as mysql.Pool).execute(
        "UPDATE factures SET statut_paiement = ? WHERE id = ?",
        [facturePaiement, orderRow.vente_facture_id]
      );
    }
    emitAdminEvent("commande");
    return res.json({ ok: true });
  }

  /* ── Confirm Mobile Money direct payment ── */
  if (req.body.field === "confirm_mm") {
    try {
      await ensurePaymentColumn();
      await changerStatut(id, "confirmed", adminId(session));
      await updateOrderFields(id, { statut_paiement: "paye" });
      const actor = { id: typeof session.id === "number" ? session.id : undefined, nom: session.nom };
      await ensureOrderVente(id, actor).catch(e => console.error("[orders] ensureOrderVente confirm_mm:", e));
      // Payment received but not yet delivered — mark as 'paye', not 'paye_total'
      // 'paye_total' (Complet) is only set when delivery is confirmed
      await (db as mysql.Pool).execute(
        "UPDATE factures SET statut_paiement = 'paye' WHERE order_id = ? AND statut != 'annule'",
        [id]
      ).catch(() => {});
      await addOrderEvent(id, "confirmed", "Paiement Mobile Money vérifié — commande confirmée", session.nom);
      invalidateVentesStats();
      emitAdminEvent("finance");
      emitAdminEvent("commande");
      emitAdminEvent("vente");
      return res.json({ ok: true });
    } catch (err) {
      if (err instanceof CreanceError) return res.status(err.status).json({ error: err.message });
      console.error("[orders] confirm_mm failed:", err);
      return res.status(500).json({ error: err instanceof Error ? err.message : "Erreur serveur." });
    }
  }

  /* ── Full order update ── */
  if (req.body.field === "update") {
    const { nom, telephone, adresse, zone_livraison, note, delivery_fee, lien_localisation } = req.body;
    const items = lireItems(req.body.items);
    if (!items) return res.status(400).json({ error: "Un article est invalide." });
    const subtotal     = items.reduce((s, i) => s + i.total, 0);
    const deliveryFee  = Number(delivery_fee ?? 0);
    const total        = subtotal + deliveryFee;
    try {
      await changerArticles(id, items, adminId(session));
    } catch (e) {
      if (e instanceof CreanceError) return res.status(e.status).json({ error: e.message });
      throw e;
    }
    await updateOrderFields(id, {
      nom, telephone, adresse, zone_livraison, note,
      delivery_fee: deliveryFee,
      subtotal,
      total,
      lien_localisation: lien_localisation ?? null,
    });
    await addOrderEvent(id, "modifiée", "Commande modifiée par l'admin", session.nom);
    emitAdminEvent("stock");
    emitAdminEvent("commande");
    return res.json({ ok: true });
  }

  return res.status(400).json({ error: "Action non reconnue." });
});

router.delete("/api/admin/orders/:id", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!["super_admin", "admin"].includes(session.role)) {
    return res.status(403).json({ error: "Accès refusé." });
  }
  try {
    await supprimerCommande(Number(req.params.id), { id: adminId(session), nom: session.nom });
    emitAdminEvent("stock");
    emitAdminEvent("commande");
    emitAdminEvent("finance");
    emitAdminEvent("vente");
    res.json({ ok: true });
  } catch (err) {
    console.error("[orders] delete failed:", err);
    res.status(500).json({ error: "Suppression impossible, rien n'a été modifié." });
  }
});

export default router;
