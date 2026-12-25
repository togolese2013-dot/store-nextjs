import { createHmac, timingSafeEqual } from "crypto";
import type { NextFunction, Request, Response } from "express";
import type { IncomingMessage } from "http";

// WhatsApp messages arrive on a public address. Meta signs each one with the secret of the app:
// without this check, anybody could write in the inbox in the name of a customer.

const SECRET  = process.env.META_APP_SECRET;
const WEBHOOK = /^\/api\/(webhooks\/whatsapp|admin\/whatsapp\/webhook)(\?|$)/;
if (!SECRET) console.warn("[whatsapp] META_APP_SECRET is not set: the sender of the messages is not checked.");

type Signed = IncomingMessage & { url?: string; rawBody?: Buffer };

/** The signature covers the exact bytes received (option `verify` of express.json). */
export function garderCorps(req: Signed, _res: unknown, buffer: Buffer): void {
  if (SECRET && WEBHOOK.test(req.url ?? "")) req.rawBody = buffer;
}

export function verifierMeta(req: Request, res: Response, next: NextFunction): void {
  if (!SECRET) return next();
  const recue    = Buffer.from(String(req.headers["x-hub-signature-256"] ?? ""));
  const attendue = Buffer.from(`sha256=${createHmac("sha256", SECRET).update((req as unknown as Signed).rawBody ?? "").digest("hex")}`);
  if (recue.length === attendue.length && timingSafeEqual(recue, attendue)) return next();
  console.warn("[whatsapp] message refused: wrong signature");
  res.sendStatus(403);
}
