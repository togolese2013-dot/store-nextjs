import express from "express";
import { verifierMeta } from "../lib/meta-signature";
import { db } from "@/lib/db";
import { getSetting } from "@/lib/admin-db";
import { updateRelanceStatut } from "@/lib/creances";
import { emitAdminEvent } from "../lib/admin-events";

const router = express.Router();

const FALLBACK_VERIFY_TOKEN = process.env.WA_VERIFY_TOKEN ?? "togolese_webhook";

export async function ensureWaMessagesTable() {
  try {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS wa_messages (
        id            INT AUTO_INCREMENT PRIMARY KEY,
        telephone     VARCHAR(30)  NOT NULL,
        direction     ENUM('inbound','outbound') NOT NULL,
        body          TEXT         NOT NULL,
        wa_message_id VARCHAR(100) NULL,
        contact_name  VARCHAR(100) NULL,
        lu            TINYINT(1)   NOT NULL DEFAULT 0,
        sent_by       VARCHAR(100) NULL,
        created_at    DATETIME     DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_telephone  (telephone),
        INDEX idx_created_at (created_at)
      )
    `);
  } catch (err) {
    console.error("[ensureWaMessagesTable]", err);
  }
}

/* ── Vérification webhook Meta ─────────────────────────────────────────── */
router.get("/api/webhooks/whatsapp", async (req, res) => {
  const mode      = req.query["hub.mode"];
  const token     = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  const verifyToken = (await getSetting("wa_webhook_verify_token")) || FALLBACK_VERIFY_TOKEN;
  if (mode === "subscribe" && token === verifyToken) {
    return res.status(200).send(challenge);
  }
  return res.status(403).end();
});

/* ── Réception messages entrants ───────────────────────────────────────── */
router.post("/api/webhooks/whatsapp", verifierMeta, async (req, res) => {
  res.sendStatus(200); // acknowledge immediately — Meta retries if not 200 fast

  try {
    const value = req.body?.entry?.[0]?.changes?.[0]?.value;

    // Same Meta app receives webhooks for other WhatsApp Business Accounts on this
    // Business Manager (e.g. "Hamid Cargo") — ignore anything not addressed to our number.
    const ourPhoneNumberId = await getSetting("wa_phone_number_id");
    if (ourPhoneNumberId && value?.metadata?.phone_number_id && value.metadata.phone_number_id !== ourPhoneNumberId) {
      return;
    }

    if (value?.statuses?.length) {
      for (const s of value.statuses as Record<string, unknown>[]) {
        console.log("[WA][status]", JSON.stringify(s));
        const error = (s.errors as { title?: string }[] | undefined)?.[0]?.title ?? null;
        if (await updateRelanceStatut(String(s.id ?? ""), String(s.status ?? ""), error)) emitAdminEvent("creance");
      }
    }

    if (!value?.messages?.length) return;

    const contactName: string | null =
      value.contacts?.[0]?.profile?.name ?? null;

    for (const msg of value.messages as Record<string, unknown>[]) {
      if (msg.type !== "text") continue;
      const from  = String(msg.from ?? "");
      const body  = String((msg.text as Record<string, unknown>)?.body ?? "");
      const waId  = String(msg.id ?? "");
      if (!from || !body) continue;

      await db.execute(
        `INSERT INTO wa_messages (telephone, direction, body, wa_message_id, contact_name)
         VALUES (?, 'inbound', ?, ?, ?)`,
        [from, body, waId, contactName],
      );

      emitAdminEvent("message", {
        from,
        body,
        nom: contactName ?? from,
      });
    }
  } catch (err) {
    console.error("[webhook/whatsapp]", err);
  }
});

export default router;
