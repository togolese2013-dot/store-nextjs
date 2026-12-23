import { jwtVerify, SignJWT } from "jose";
import type { Request, Response } from "express";
import { hasPageAccess, type AdminPermissions, type ModuleKey } from "@/lib/admin-permissions";
import { getTokenVersion } from "@/lib/admin-db";

export type { AdminPermissions };

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  console.error("FATAL: JWT_SECRET env var is not set. Server cannot start securely.");
  process.exit(1);
}
const SECRET = new TextEncoder().encode(jwtSecret);

export const COOKIE_NAME = "ts_admin_token";
const TTL = 60 * 60 * 8; // 8 hours

function cookieDomain(): string | undefined {
  if (process.env.NODE_ENV !== "production") return undefined;
  if (process.env.AUTH_COOKIE_DOMAIN) return process.env.AUTH_COOKIE_DOMAIN;

  const siteUrl = process.env.FRONTEND_URL || process.env.NEXT_PUBLIC_SITE_URL;
  if (siteUrl) {
    try {
      const host = new URL(siteUrl).hostname;
      if (host === "togolese.tg" || host.endsWith(".togolese.tg")) return ".togolese.tg";
      if (host === "togolese.fr" || host.endsWith(".togolese.fr")) return ".togolese.fr";
    } catch {
      // Fall back to host-only cookies if the configured URL is malformed.
    }
  }

  return undefined;
}

export interface AdminPayload {
  id:                   number;
  username:             string;
  email:                string | null;
  nom:                  string;
  role:                 string;
  poste?:               string;
  permissions:          AdminPermissions | null;
  must_change_password?: boolean;
  token_version:        number;
}

export async function signToken(payload: AdminPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${TTL}s`)
    .sign(SECRET);
}

export async function verifyToken(token: string): Promise<AdminPayload | null> {
  try {
    const { payload } = await jwtVerify(token, SECRET);
    return payload as unknown as AdminPayload;
  } catch {
    return null;
  }
}

const sessions = new WeakMap<Request, Promise<AdminPayload | null>>();

/** Signed-in account, resolved once per request (the access table and the route both ask). */
export function getSession(req: Request): Promise<AdminPayload | null> {
  let session = sessions.get(req);
  if (!session) {
    session = readSession(req);
    sessions.set(req, session);
  }
  return session;
}

async function readSession(req: Request): Promise<AdminPayload | null> {
  const token = req.cookies?.[COOKIE_NAME];
  if (!token) return null;
  const payload = await verifyToken(token);
  if (!payload) return null;

  // Verify token_version matches DB — catches revoked tokens (logout, password change)
  try {
    const table = payload.role === "staff" ? "utilisateurs" : "admin_users";
    const dbVersion = await getTokenVersion(table, Number(payload.id));
    if (payload.token_version !== dbVersion) return null;
  } catch {
    // DB unreachable — fail open to avoid locking everyone out on DB hiccup
    return payload;
  }

  return payload;
}

export const isAdminRole = (session: AdminPayload) => ["super_admin", "admin"].includes(session.role);

/** Admins may open everything, team members only what was ticked for them. */
export function sessionCan(session: AdminPayload, module: ModuleKey, page: string): boolean {
  return isAdminRole(session) || hasPageAccess(session.role, session.permissions, module, page);
}

export function setAuthCookie(res: Response, token: string) {
  const domain = cookieDomain();
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    maxAge:   TTL * 1000,
    path:     "/",
    domain,
    secure:   process.env.NODE_ENV === "production",
  });
}

export function clearAuthCookie(res: Response) {
  res.clearCookie(COOKIE_NAME, {
    path:   "/",
    domain: cookieDomain(),
    secure: process.env.NODE_ENV === "production",
  });
}
