import express from "express";
import { emitAdminEvent } from "../lib/admin-events";
import { addOrderEvent, createPaymentPlan, ensureOrderVente, getSetting } from "@/lib/admin-db";
import { sendOrderNotifications } from "../lib/whatsapp";
import { articleManquant, creerCommande } from "@/lib/commandes";
import { CreanceError } from "@/lib/creances";
import { db } from "@/lib/db";
import { noterAction } from "@/lib/journal";
import { isReseau } from "@/lib/origines";
import { formatPrice } from "@/lib/utils";
import { lireCoupon, normaliserCode } from "@/lib/coupons";
import { montantCoupon } from "@/lib/ventes-regles";
import { getClientSession } from "../lib/client-auth";
import { ensurePaymentTables } from "./admin/payment-plans";
import type mysql from "mysql2/promise";
import { v2 as cloudinary } from "cloudinary";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key:    process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

async function uploadScreenshotToCloudinary(base64Data: string): Promise<string> {
  // Strip data URL prefix if present
  const data = base64Data.replace(/^data:[^;]+;base64,/, "");
  const buffer = Buffer.from(data, "base64");

  if (buffer.length > 10 * 1024 * 1024) {
    throw new Error("Image trop volumineuse (max 10 Mo).");
  }

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder:        "togolese-payment-proofs",
        resource_type: "image",
        format:        "jpg",
        quality:       "auto",
      },
      (error, result) => {
        if (error || !result) reject(error ?? new Error("Upload échoué"));
        else resolve(result.secure_url);
      }
    );
    stream.end(buffer);
  });
}

const router = express.Router();

function normalizeTogoPhone(raw: string): string | null {
  const digits = String(raw ?? "").replace(/\D/g, "");
  const local = digits.startsWith("228") ? digits.slice(3) : digits;
  return local.length === 8 ? `+228 ${local}` : null;
}

let _orderColsReady = false;
async function ensureOrderCols() {
  if (_orderColsReady) return;
  const pool = db as mysql.Pool;
  for (const ddl of [
    "ALTER TABLE orders ADD COLUMN lien_localisation VARCHAR(500) NULL",
    "ALTER TABLE orders ADD COLUMN client_user_id INT NULL",
    "ALTER TABLE orders ADD COLUMN mm_transaction_ref VARCHAR(500) NULL",
    "ALTER TABLE orders ADD COLUMN payment_mode VARCHAR(30) NULL",
    "ALTER TABLE orders ADD COLUMN ref_code VARCHAR(20) NULL",
    "ALTER TABLE orders ADD COLUMN coupon_code VARCHAR(50) NULL",
    "ALTER TABLE orders ADD COLUMN coupon_remise INT NULL",
  ]) {
    try { await pool.execute(ddl); } catch (e: any) {
      if (e?.code !== "ER_DUP_FIELDNAME") throw e;
    }
  }
  // Migrate existing VARCHAR(100) → VARCHAR(500) to fit Cloudinary URLs
  try {
    await pool.execute(
      "ALTER TABLE orders MODIFY COLUMN mm_transaction_ref VARCHAR(500) NULL"
    );
  } catch {}
  _orderColsReady = true;
}

// ── Server-side price validation ─────────────────────────────────────────────
// Prevents client-side price manipulation (e.g. submitting total: 1 FCFA)
// Best-effort: if DB query fails (e.g. table missing), logs and allows order.
const PRICE_TOLERANCE = 100; // FCFA — rounding tolerance

async function validateOrderPricing(
  items: Array<{ id?: number; produit_id?: number; qty?: number; quantite?: number; variantId?: number }>,
  zone_livraison: string | undefined,
  delivery_fee_claimed: number,
  coupon_code: string | undefined,
  coupon_remise_claimed: number,
  total_claimed: number,
  ref_code?: string | undefined,
): Promise<{ ok: true; subtotal: number; fee: number; remise: number } | { ok: false; error: string }> {
  try {
    const pool = db as mysql.Pool;

    // 1. Recalculate subtotal from DB prices
    const productIds = items
      .map(i => Number(i.id ?? i.produit_id))
      .filter(id => id > 0);

    if (productIds.length === 0) return { ok: false, error: "Aucun article valide." };

    const ph = productIds.map(() => "?").join(",");
    const [products] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT id, prix_unitaire, COALESCE(remise, 0) AS remise FROM produits WHERE id IN (${ph}) AND actif = 1`,
      productIds
    );
    const priceMap = new Map<number, { prix: number; remise: number }>();
    for (const p of products) {
      priceMap.set(Number(p.id), { prix: Number(p.prix_unitaire), remise: Number(p.remise) });
    }

    // Fetch variant prices for items that have a variantId
    const variantIds = items.map(i => Number(i.variantId)).filter(v => v > 0);
    const variantPriceMap = new Map<number, number>();
    if (variantIds.length > 0) {
      try {
        const vph = variantIds.map(() => "?").join(",");
        const [vrows] = await pool.execute<mysql.RowDataPacket[]>(
          `SELECT id, prix FROM product_variants WHERE id IN (${vph})`, variantIds
        );
        for (const v of vrows) variantPriceMap.set(Number(v.id), Number(v.prix));
      } catch { /* table may not exist — fall back to product price */ }
    }

    let serverSubtotal = 0;
    for (const item of items) {
      const pid = Number(item.id ?? item.produit_id);
      const qty = Math.max(1, Number(item.qty ?? item.quantite ?? 1));
      const prod = priceMap.get(pid);
      if (!prod) return { ok: false, error: `Produit introuvable ou inactif : ID ${pid}` };
      // Use variant price if present, otherwise product price minus remise
      const unitPrice = item.variantId && variantPriceMap.has(Number(item.variantId))
        ? variantPriceMap.get(Number(item.variantId))!
        : prod.remise > 0
          ? Math.max(0, prod.prix - prod.remise)
          : prod.prix;
      serverSubtotal += unitPrice * qty;
    }

    // 2. Validate delivery fee
    let serverFee = 0;
    if (zone_livraison) {
      try {
        const [zones] = await pool.execute<mysql.RowDataPacket[]>(
          "SELECT fee, prix_libre FROM delivery_zones WHERE nom = ? AND actif = 1 LIMIT 1",
          [zone_livraison]
        );
        const zone = zones[0];
        if (zone) {
          if (zone.prix_libre) {
            // "Prix à confirmer" — accept claimed fee up to 20 000 FCFA
            serverFee = Math.min(Number(delivery_fee_claimed), 20000);
          } else {
            serverFee = Number(zone.fee ?? 0);
            if (Math.abs(Number(delivery_fee_claimed) - serverFee) > PRICE_TOLERANCE) {
              return { ok: false, error: "Frais de livraison invalides." };
            }
          }
        } else {
          // Zone not found — accept claimed fee (might be a custom/new zone)
          serverFee = Number(delivery_fee_claimed ?? 0);
        }
      } catch {
        // delivery_zones table might not exist yet — accept claimed fee
        serverFee = Number(delivery_fee_claimed ?? 0);
      }
    }

    // 3a. Referral discount (rate from settings, default 10%)
    let filleulPct = 10;
    try {
      const v = await getSetting("referral_filleul_pct");
      if (v) filleulPct = Math.max(0, Math.min(100, Number(v)));
    } catch {}
    const referralDiscount = ref_code ? Math.round(serverSubtotal * filleulPct / 100) : 0;

    // 3b. Validate coupon discount
    let serverRemise = 0;
    if (coupon_code) {
      try {
        const { coupon } = await lireCoupon(normaliserCode(coupon_code));
        if (coupon && serverSubtotal >= coupon.min_order) serverRemise = montantCoupon(coupon, serverSubtotal);
        // If coupon_remise_claimed > server-calculated remise → fraud attempt
        if (Number(coupon_remise_claimed) > serverRemise + PRICE_TOLERANCE) {
          return { ok: false, error: "Remise coupon invalide." };
        }
        // Use server-calculated remise (authoritative)
      } catch {
        // coupons table might not exist → accept claimed remise
        serverRemise = Number(coupon_remise_claimed ?? 0);
      }
    }

    // 4. Compare totals
    const expectedTotal = serverSubtotal - referralDiscount - serverRemise + serverFee;
    if (Math.abs(total_claimed - expectedTotal) > PRICE_TOLERANCE) {
      console.warn(
        `[orders] Price mismatch: claimed=${total_claimed}, expected=${expectedTotal}`,
        `(sub=${serverSubtotal}, fee=${serverFee}, remise=${serverRemise})`
      );
      return { ok: false, error: `Total invalide. Attendu : ${expectedTotal} FCFA, reçu : ${total_claimed} FCFA.` };
    }

    return { ok: true, subtotal: serverSubtotal, fee: serverFee, remise: serverRemise };
  } catch (err) {
    // Validation error (e.g. missing column) — log and allow order to proceed
    console.error("[orders] price validation error (non-blocking):", err);
    return { ok: true, subtotal: Number(total_claimed), fee: Number(delivery_fee_claimed), remise: Number(coupon_remise_claimed ?? 0) };
  }
}

// Asked when the payment page opens: a customer must not pay for an article that is gone
router.post("/api/orders/stock", async (req, res) => {
  const items = req.body?.items;
  if (!Array.isArray(items) || items.length === 0 || items.length > 100) return res.status(400).json({ error: "Articles requis." });
  try {
    res.json({ manquant: await articleManquant(items) });
  } catch (err) {
    console.error("[orders] stock", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// POST /api/orders  — public, no auth required
router.post("/api/orders", async (req, res) => {
  try {
    await ensureOrderCols();
    await ensurePaymentTables();

    const {
      nom, telephone, adresse, zone_livraison, delivery_fee,
      note, lien_localisation, items, subtotal, total,
      payment_mode, nb_tranches, ref_code,
      coupon_code, coupon_remise,
      mm_screenshot_b64, origine,
    } = req.body;

    if (!telephone?.trim() || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: "Téléphone et articles requis." });
    }
    const cleanTelephone = normalizeTogoPhone(telephone);
    if (!cleanTelephone) {
      return res.status(400).json({ error: "Le numéro WhatsApp doit contenir exactement 8 chiffres togolais." });
    }
    if ((payment_mode === "moov_direct" || payment_mode === "yas_direct") && !mm_screenshot_b64) {
      return res.status(400).json({ error: "La capture d'écran de confirmation est obligatoire." });
    }

    // Upload payment screenshot to Cloudinary
    let mm_transaction_ref: string | null = null;
    if (mm_screenshot_b64) {
      try {
        mm_transaction_ref = await uploadScreenshotToCloudinary(mm_screenshot_b64);
      } catch (uploadErr) {
        console.error("[orders] screenshot upload failed:", uploadErr);
        return res.status(500).json({ error: "Échec de l'upload de la capture d'écran. Réessayez." });
      }
    }

    // Server-side price validation — prevents client-side total manipulation
    const priceCheck = await validateOrderPricing(
      items,
      zone_livraison,
      Number(delivery_fee ?? 0),
      coupon_code,
      Number(coupon_remise ?? 0),
      Number(total ?? 0),
      ref_code,
    );
    if (!priceCheck.ok) {
      return res.status(400).json({ error: priceCheck.error });
    }

    // Validate installment params
    const isEchelonne = ["2x", "3x", "4x"].includes(payment_mode);
    const tranches    = isEchelonne ? Math.max(2, Math.min(4, Number(nb_tranches) || 4)) : null;

    const { id } = await creerCommande({
      nom:            nom          ?? "",
      telephone:      cleanTelephone,
      adresse:        adresse      ?? "",
      zone_livraison: zone_livraison ?? "",
      delivery_fee:   Number(delivery_fee ?? 0),
      note:           note         ?? "",
      items,
      subtotal:       Number(subtotal ?? 0),
      total:          Number(total   ?? 0),
      origine:        isReseau(origine) ? origine : "site",
    });
    emitAdminEvent("stock");

    const pool = db as mysql.Pool;

    // Link to client account if logged in
    const clientSession = await getClientSession(req).catch(() => null);
    if (clientSession?.id) {
      await pool.execute(
        "UPDATE orders SET client_user_id = ? WHERE id = ?",
        [clientSession.id, id]
      );
    }

    // Increment referral uses_count + credit parrain gain
    if (ref_code) {
      (async () => {
        try {
          const safeCode = String(ref_code).trim().toUpperCase();
          let parrainPct = 5;
          try {
            const v = await getSetting("referral_parrain_pct");
            if (v) parrainPct = Math.max(0, Math.min(100, Number(v)));
          } catch {}
          const gain = Math.round(Number(pricing.subtotal) * parrainPct / 100);
          await pool.execute(
            `UPDATE referrals SET uses_count = uses_count + 1, gains_total = COALESCE(gains_total, 0) + ? WHERE code = ?`,
            [gain, safeCode]
          );
        } catch {}
      })();
    }

    // Increment coupon uses_count
    if (coupon_code) {
      pool.execute(
        `UPDATE coupons SET uses_count = uses_count + 1 WHERE code = ?`,
        [String(coupon_code).trim().toUpperCase()]
      ).catch(() => {});
    }

    // Save extra fields
    const extraUpdates: string[] = [];
    const extraValues: unknown[] = [];
    if (lien_localisation)    { extraUpdates.push("lien_localisation = ?");    extraValues.push(lien_localisation); }
    if (payment_mode)         { extraUpdates.push("payment_mode = ?");         extraValues.push(payment_mode); }
    if (mm_transaction_ref)   { extraUpdates.push("mm_transaction_ref = ?");   extraValues.push(mm_transaction_ref); }
    if (ref_code)             { extraUpdates.push("ref_code = ?");             extraValues.push(String(ref_code).trim().toUpperCase()); }
    if (coupon_code)          { extraUpdates.push("coupon_code = ?");          extraValues.push(String(coupon_code).trim().toUpperCase()); }
    if (coupon_remise)        { extraUpdates.push("coupon_remise = ?");        extraValues.push(Number(coupon_remise)); }
    if (extraUpdates.length > 0) {
      await pool.execute(
        `UPDATE orders SET ${extraUpdates.join(", ")} WHERE id = ?`,
        [...extraValues, id]
      );
    }

    // Payment plan: put order in "plan_paiement" status and create tranches
    if (isEchelonne && tranches) {
      await pool.execute(
        "UPDATE orders SET status = 'plan_paiement' WHERE id = ?", [id]
      );
      await createPaymentPlan({
        order_id:      id,
        nb_tranches:   tranches,
        montant_total: Number(total ?? 0),
      });
      await addOrderEvent(id, "plan_paiement",
        `Paiement en ${tranches} fois — tranche 1 à régler pour confirmer`
      );
    } else if (payment_mode === "moov_direct" || payment_mode === "yas_direct") {
      // Mobile money — reste en attente de vérification manuelle
      await addOrderEvent(id, "pending", "Commande passée en ligne — vérification paiement mobile money en attente");
    } else {
      // Paiement à la livraison — confirmation et livraison automatiques
      await pool.execute("UPDATE orders SET status = 'confirmed' WHERE id = ?", [id]);
      await addOrderEvent(id, "confirmed", "Confirmé automatiquement (paiement à la livraison)");
      // Créer l'entrée livraison immédiatement
      try {
        const [[existingLiv]] = await pool.execute<mysql.RowDataPacket[]>(
          "SELECT id FROM livraisons_ventes WHERE order_id = ? LIMIT 1", [id]
        );
        if (!existingLiv) {
          const [[orderRow]] = await pool.execute<mysql.RowDataPacket[]>(
            "SELECT reference FROM orders WHERE id = ? LIMIT 1", [id]
          );
          const livRef = `LV-${orderRow?.reference ?? id}`;
          await pool.execute(
            `INSERT IGNORE INTO livraisons_ventes
               (reference, facture_id, client_nom, client_tel, adresse, contact_livraison,
                lien_localisation, statut, note, order_id)
             VALUES (?, NULL, ?, ?, ?, ?, ?, 'en_attente', NULL, ?)`,
            [
              livRef,
              nom            ?? null,
              cleanTelephone ?? null,
              adresse        ?? null,
              cleanTelephone ?? null,
              lien_localisation ?? null,
              id,
            ]
          );
        }
      } catch (e) {
        console.error("[orders] auto livraison creation failed:", e);
      }
    }

    await ensureOrderVente(id);

    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      "SELECT reference, created_at FROM orders WHERE id = ? LIMIT 1", [id]
    );
    const reference = (rows[0]?.reference as string) ?? `CMD-${id}`;

    // Refresh ventes card — cash orders are confirmed immediately so finance data changes at creation
    const isCash = !["moov_direct", "yas_direct", "2x", "3x", "4x"].includes(payment_mode ?? "");
    if (isCash) emitAdminEvent("finance");

    emitAdminEvent("commande", {
      id,
      reference,
      nom:        nom        ?? "",
      total:      Number(total ?? 0),
      created_at: String(rows[0]?.created_at ?? new Date().toISOString().slice(0, 19).replace("T", " ")),
    });

    noterAction({
      compte: "site", auteur_id: 0, auteur_nom: String(nom || "Client du site"), domaine: "commandes", action: "site commande",
      cible: reference, details: [`Total : ${formatPrice(Number(total ?? 0))}`],
    }).catch(err => console.error("[journal] site order", err));

    // WhatsApp notifications — non-blocking
    sendOrderNotifications({
      id,
      reference,
      nom:       nom ?? "",
      telephone: cleanTelephone,
      items:     items ?? [],
      total:     Number(total ?? 0),
    }).catch(console.error);

    return res.json({ success: true, id, reference, payment_mode: payment_mode ?? "comptant" });
  } catch (err) {
    if (err instanceof CreanceError) {
      const paye = ["moov_direct", "yas_direct"].includes(req.body?.payment_mode);
      return res.status(err.status).json({ error: paye ? `${err.message} Si vous avez déjà payé, envoyez-nous la capture sur WhatsApp.` : err.message });
    }
    return res.status(500).json({ error: err instanceof Error ? err.message : "Erreur serveur." });
  }
});

export default router;
