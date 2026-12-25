import express from "express";
import bcrypt from "bcryptjs";
import {
  getAdminByUsername, getAdminByEmail,
  updateAdminLastLogin, createAdminUser,
  getUtilisateurByUsername,
  updateAdminPassword, updateUtilisateurPassword,
  getTokenVersion, incrementTokenVersion,
  getAdminById, getUtilisateurById,
} from "@/lib/admin-db";
import { db } from "@/lib/db";
import {
  signToken, getSession, setAuthCookie, clearAuthCookie, setChallengeCookie, readChallengeCookie, clearChallengeCookie,
  setDeviceCookie, readDeviceCookie, type AdminPayload,
} from "../../lib/auth";
import { personneOf } from "../../lib/handle";
import { notifier, retirerAppareils } from "../../lib/notifications";
import { attemptsLeft, isLocked, lockedMessage, MAX_ATTEMPTS, recordFailure, resetLock } from "../../lib/verrou";
import { appareilReconnu, etatDoubleAuth, oublierAppareils, reconnaitreAppareil, verifierCode } from "@/lib/double-auth";
import { logSecurityEvent } from "../../lib/security-log";
import type { AdminPermissions } from "@/lib/admin-permissions";
import type mysql from "mysql2/promise";

function getIp(req: express.Request): string {
  return (
    (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() ??
    req.socket?.remoteAddress ??
    "unknown"
  );
}

const router = express.Router();

/* ── End of the sign-in ──────────────────────────────────────────────────── */
/** `slug`: the name typed, as noted among the sign-ins. Asks for a code first when the account wants one. */
async function finishLogin(req: express.Request, res: express.Response, slug: string, payload: AdminPayload) {
  const personne = personneOf(payload);
  if ((await etatDoubleAuth(personne)).active && !(await appareilReconnu(personne, readDeviceCookie(req, personne)))) {
    await setChallengeCookie(res, slug, payload);
    return res.json({ ok: true, code_requis: true });
  }
  return openSession(req, res, slug, payload);
}

async function openSession(req: express.Request, res: express.Response, slug: string, payload: AdminPayload) {
  if (payload.role !== "staff") await updateAdminLastLogin(payload.id);
  setAuthCookie(res, await signToken(payload));
  logSecurityEvent("login_success", slug, getIp(req), req.headers["user-agent"], `role=${payload.role}`);
  return res.json({ ok: true, nom: payload.nom, role: payload.role, poste: payload.poste, must_change_password: payload.must_change_password });
}

/** One notification per lock, and only for accounts that exist. */
function tellLocked(attempts: number, nom: string) {
  if (attempts !== MAX_ATTEMPTS) return;
  notifier("securite", { titre: "Compte bloqué 15 minutes", texte: `${MAX_ATTEMPTS} essais refusés pour le compte de ${nom}.`, url: "/admin/journal", tag: "compte-bloque" });
}

/* ── Login ────────────────────────────────────────────────────────────────── */
router.post("/api/admin/auth/login", async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: "Nom d'utilisateur et mot de passe requis." });
    }

    const slug = (username as string).trim().toLowerCase();

    // Check lockout before any DB query
    const lock = isLocked(slug);
    if (lock.locked) {
      logSecurityEvent("login_locked", slug, getIp(req), req.headers["user-agent"]);
      return res.status(429).json({
        error: lockedMessage(lock.minutesLeft),
      });
    }

    // Try username first, then email fallback for existing accounts
    let user = await getAdminByUsername(slug)
      ?? await getAdminByEmail(slug);

    if (!user) {
      // Bootstrap: create the first super_admin if table is empty
      const [rows] = await (db as import("mysql2/promise").Pool).execute<mysql.RowDataPacket[]>(
        "SELECT COUNT(*) as cnt FROM admin_users"
      );
      if (Number(rows[0]?.cnt) === 0) {
        const hash = await bcrypt.hash(password, 12);
        await createAdminUser({
          nom:           "Admin",
          username:      slug,
          email:         null,
          password_hash: hash,
          role:          "super_admin",
        });
        user = await getAdminByUsername(slug);
      }
    }

    // Fallback: check utilisateurs (operational team) by username
    if (!user) {
      const teamMember = await getUtilisateurByUsername(slug);
      if (teamMember) {
        const validTeam = await bcrypt.compare(password, teamMember.mot_de_passe);
        if (!validTeam) {
          const attempts = recordFailure(slug);
          tellLocked(attempts, teamMember.nom);
          const remaining = Math.max(0, MAX_ATTEMPTS - attempts);
          logSecurityEvent("login_failure", slug, getIp(req), req.headers["user-agent"], `attempts=${attempts}`);
          const msg = remaining > 0
            ? `Identifiants incorrects. ${remaining} tentative${remaining > 1 ? "s" : ""} restante${remaining > 1 ? "s" : ""}.`
            : `Compte verrouillé pour 15 minutes.`;
          return res.status(401).json({ error: msg });
        }
        resetLock(slug);

        let permissions: AdminPermissions | null = null;
        if (teamMember.permissions) {
          try { permissions = JSON.parse(teamMember.permissions) as AdminPermissions; } catch { /* ignore */ }
        }

        const mustChange = Boolean((teamMember as unknown as { must_change_password?: number }).must_change_password);
        const tokenVersion = await getTokenVersion("utilisateurs", teamMember.id);
        return await finishLogin(req, res, slug, {
          id:                  teamMember.id,
          username:            teamMember.username ?? slug,
          email:               teamMember.email,
          nom:                 teamMember.nom,
          role:                "staff",
          poste:               teamMember.poste,
          permissions,
          must_change_password: mustChange,
          token_version:       tokenVersion,
        });
      }
      recordFailure(slug);
      logSecurityEvent("login_failure", slug, getIp(req), req.headers["user-agent"], "user_not_found");
      return res.status(401).json({ error: "Identifiants incorrects.", attemptsLeft: attemptsLeft(slug) });
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      const attempts = recordFailure(slug);
      tellLocked(attempts, user.nom);
      const remaining = Math.max(0, MAX_ATTEMPTS - attempts);
      logSecurityEvent("login_failure", slug, getIp(req), req.headers["user-agent"], `attempts=${attempts}`);
      const msg = remaining > 0
        ? `Identifiants incorrects. ${remaining} tentative${remaining > 1 ? "s" : ""} restante${remaining > 1 ? "s" : ""}.`
        : `Compte verrouillé pour 15 minutes.`;
      return res.status(401).json({ error: msg });
    }

    resetLock(slug);

    let permissions: AdminPermissions | null = null;
    if (user.permissions) {
      try { permissions = JSON.parse(user.permissions) as AdminPermissions; } catch { /* ignore */ }
    }

    const mustChange = Boolean(user.must_change_password);
    const tokenVersion = await getTokenVersion("admin_users", user.id);
    return await finishLogin(req, res, slug, {
      id:                  user.id,
      username:            user.username,
      email:               user.email,
      nom:                 user.nom,
      role:                user.role,
      poste:               user.poste ?? undefined,
      permissions,
      must_change_password: mustChange,
      token_version:       tokenVersion,
    });
  } catch (err) {
    console.error("[admin login]", err);
    return res.status(500).json({ error: "Erreur serveur." });
  }
});

/** Second step, for the accounts with double authentication. */
router.post("/api/admin/auth/login/code", async (req, res) => {
  try {
    const challenge = await readChallengeCookie(req);
    if (!challenge) return res.status(401).json({ error: "Trop de temps a passé. Entrez de nouveau votre mot de passe.", recommencer: true });
    const { slug, payload } = challenge;
    const personne = personneOf(payload);
    const key  = `code:${personne.compte}:${personne.id}`;
    const lock = isLocked(key);
    if (lock.locked) return res.status(429).json({ error: lockedMessage(lock.minutesLeft) });

    // Counted before the check, so that tries sent together are counted too
    const attempts = recordFailure(key);
    const moyen = await verifierCode(personne, req.body?.code);
    if (!moyen) {
      logSecurityEvent("code_failure", slug, getIp(req), req.headers["user-agent"], `attempts=${attempts}`);
      tellLocked(attempts, payload.nom);
      return res.status(401).json({ error: attempts < MAX_ATTEMPTS ? "Code incorrect ou déjà utilisé." : "Compte verrouillé pour 15 minutes." });
    }
    resetLock(key);
    if (moyen === "secours") {
      logSecurityEvent("code_recovery", slug, getIp(req), req.headers["user-agent"]);
      notifier("securite", { titre: "Code de secours utilisé", texte: `${payload.nom} s'est connecté avec un code de secours.`, url: "/admin/journal", tag: "secours" });
    }
    if (req.body?.reconnaitre === true) setDeviceCookie(res, personne, await reconnaitreAppareil(personne));
    clearChallengeCookie(res);
    return await openSession(req, res, slug, payload);
  } catch (err) {
    console.error("[admin login code]", err);
    return res.status(500).json({ error: "Erreur serveur." });
  }
});

router.patch("/api/admin/auth/change-password", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });

  const { currentPassword, newPassword } = req.body as Record<string, string>;
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: "Ancien et nouveau mot de passe requis." });
  }
  if (newPassword.length < 8) {
    return res.status(400).json({ error: "Le mot de passe doit contenir au moins 8 caractères." });
  }

  try {
    const pool = db as import("mysql2/promise").Pool;

    if (session.role === "staff") {
      // utilisateurs table
      const [rows] = await pool.execute<import("mysql2/promise").RowDataPacket[]>(
        "SELECT mot_de_passe FROM utilisateurs WHERE id = ? AND actif = 1 LIMIT 1", [session.id]
      );
      const row = (rows as import("mysql2/promise").RowDataPacket[])[0];
      if (!row) return res.status(404).json({ error: "Compte introuvable." });
      const valid = await bcrypt.compare(currentPassword, row.mot_de_passe);
      if (!valid) return res.status(401).json({ error: "Ancien mot de passe incorrect." });
      const hash = await bcrypt.hash(newPassword, 12);
      await updateUtilisateurPassword(Number(session.id), hash);
    } else {
      // admin_users table
      const [rows] = await pool.execute<import("mysql2/promise").RowDataPacket[]>(
        "SELECT password_hash FROM admin_users WHERE id = ? AND actif = 1 LIMIT 1", [session.id]
      );
      const row = (rows as import("mysql2/promise").RowDataPacket[])[0];
      if (!row) return res.status(404).json({ error: "Compte introuvable." });
      const valid = await bcrypt.compare(currentPassword, row.password_hash);
      if (!valid) return res.status(401).json({ error: "Ancien mot de passe incorrect." });
      const hash = await bcrypt.hash(newPassword, 12);
      await updateAdminPassword(Number(session.id), hash, true);
    }

    // Increment token_version to invalidate all other active sessions
    const table = session.role === "staff" ? "utilisateurs" : "admin_users";
    await incrementTokenVersion(table, Number(session.id));
    const newVersion = await getTokenVersion(table, Number(session.id));
    await Promise.all([retirerAppareils(personneOf(session)), oublierAppareils(personneOf(session))]);

    // Re-issue JWT with must_change_password: false and new token_version
    const permissions = session.permissions ?? null;
    const newToken = await signToken({
      id:                  session.id,
      username:            session.username,
      email:               session.email,
      nom:                 session.nom,
      role:                session.role,
      poste:               session.poste,
      permissions,
      must_change_password: false,
      token_version:       newVersion,
    });
    setAuthCookie(res, newToken);
    logSecurityEvent("password_change", session.username, getIp(req), req.headers["user-agent"]);
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : "Erreur serveur." });
  }
});

router.post("/api/admin/auth/logout", async (req, res) => {
  const session = await getSession(req);
  if (session) {
    const table = session.role === "staff" ? "utilisateurs" : "admin_users";
    await incrementTokenVersion(table, Number(session.id)).catch(() => {});
    logSecurityEvent("logout", session.username, getIp(req), req.headers["user-agent"]);
  }
  clearAuthCookie(res);
  res.json({ ok: true });
});

router.get("/api/admin/auth/me", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  res.json({ ok: true, ...session });
});

/* ── Refresh token — re-signe le JWT avec les permissions fraîches de la DB ── */
router.post("/api/admin/auth/refresh", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });

  try {
    let freshPermissions: AdminPermissions | null = null;

    if (session.role === "staff") {
      const user = await getUtilisateurById(Number(session.id));
      if (!user) return res.status(401).json({ error: "Utilisateur introuvable." });
      if (user.permissions) {
        try { freshPermissions = JSON.parse(user.permissions as unknown as string) as AdminPermissions; } catch { /* ignore */ }
      }
    } else {
      const user = await getAdminById(Number(session.id));
      if (!user) return res.status(401).json({ error: "Utilisateur introuvable." });
      if (user.permissions) {
        try { freshPermissions = JSON.parse(user.permissions as unknown as string) as AdminPermissions; } catch { /* ignore */ }
      }
    }

    const token = await signToken({
      ...session,
      permissions: freshPermissions,
    });
    setAuthCookie(res, token);
    res.json({ ok: true });
  } catch (err) {
    console.error("[auth/refresh]", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

export default router;
