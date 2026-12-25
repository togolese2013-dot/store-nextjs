import express from "express";
import bcrypt from "bcryptjs";
import type mysql from "mysql2/promise";
import { CreanceError } from "@/lib/creances";
import { db } from "@/lib/db";
import { activer, etatDoubleAuth, preparer, retirerDoubleAuth, verifierCode } from "@/lib/double-auth";
import type { AdminPayload } from "../../lib/auth";
import { handle, personneOf } from "../../lib/handle";
import { logSecurityEvent } from "../../lib/security-log";
import { isLocked, lockedMessage, recordFailure, resetLock } from "../../lib/verrou";

// Double authentication of one's own account. The team chooses; administrators cannot turn it off.

const router = express.Router();
const peutCouper = (session: AdminPayload) => session.role === "staff";
const ip = (req: express.Request) => req.ip ?? "";

/** Same lock as the second step of the sign-in. */
async function essai<T>(session: AdminPayload, verifier: () => Promise<T | null>, refus: string): Promise<T> {
  const { compte, id } = personneOf(session);
  const key  = `code:${compte}:${id}`;
  const lock = isLocked(key);
  if (lock.locked) throw new CreanceError(lockedMessage(lock.minutesLeft), 429);
  recordFailure(key);
  const result = await verifier();
  if (!result) throw new CreanceError(refus);
  resetLock(key);
  return result;
}

router.get("/api/admin/compte/double-auth", handle(async (_req, session) => ({ ...(await etatDoubleAuth(personneOf(session))), peutCouper: peutCouper(session) })));

// The password is asked again: an admin left open must not be enough to lock its owner out
router.post("/api/admin/compte/double-auth/preparer", handle(async (req, session) => {
  const motDePasse = req.body?.motDePasse;
  if (typeof motDePasse !== "string" || !motDePasse) throw new CreanceError("Entrez votre mot de passe.");
  const [[row]] = await db.execute<mysql.RowDataPacket[]>(
    session.role === "staff" ? "SELECT mot_de_passe AS hash FROM utilisateurs WHERE id = ? AND actif = 1" : "SELECT password_hash AS hash FROM admin_users WHERE id = ? AND actif = 1", [session.id]);
  await essai(session, async () => row && await bcrypt.compare(motDePasse, row.hash) || null, "Mot de passe incorrect.");
  return preparer(personneOf(session), session.username || session.nom);
}));

/** First code, or a new one to get other recovery codes. */
router.post("/api/admin/compte/double-auth/activer", handle(async (req, session) => {
  const { active } = await etatDoubleAuth(personneOf(session));
  const codes = await essai(session, () => activer(personneOf(session), req.body?.code), "Code incorrect ou déjà utilisé. Attendez le suivant.");
  logSecurityEvent(active ? "double_auth_codes" : "double_auth_on", session.username, ip(req), req.headers["user-agent"]);
  return { codes };
}));

router.delete("/api/admin/compte/double-auth", handle(async (req, session) => {
  if (!peutCouper(session)) throw new CreanceError("Un administrateur ne peut pas la désactiver.", 403);
  await essai(session, () => verifierCode(personneOf(session), req.body?.code), "Code incorrect ou déjà utilisé. Attendez le suivant.");
  await retirerDoubleAuth(personneOf(session));
  logSecurityEvent("double_auth_off", session.username, ip(req), req.headers["user-agent"]);
}));

export default router;
