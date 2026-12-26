import { timingSafeEqual } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import type { Request, Response } from "express";
import { hasPageAccess, type AdminPermissions, type ModuleKey } from "@/lib/admin-permissions";
import { getTokenVersion } from "@/lib/admin-db";
import { APPAREIL_JOURS, cleDerivee } from "@/lib/double-auth";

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

// ── Read-only key for Claude's MCP server (mcp/) ────────────────────────────
// "Authorization: Bearer <MCP_API_KEY>" opens these GET routes and nothing else.
// Without MCP_API_KEY (32 characters or more) on the server, no key is accepted.
const MCP_API_KEY = process.env.MCP_API_KEY ?? "";
const MCP_READ_ROUTES = [
  /^\/api\/admin\/ventes\/factures$/,
  /^\/api\/admin\/stock\/produits$/,
  /^\/api\/admin\/stock-boutique$/,
  /^\/api\/admin\/products\/search$/,
];
const MCP_SESSION: AdminPayload = {
  id: 0, username: "claude-mcp", email: null, nom: "Claude (lecture seule)",
  role: "admin", permissions: null, token_version: 0,
};

function mcpKeyMatches(given: string): boolean {
  if (MCP_API_KEY.length < 32) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(MCP_API_KEY);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Bearer key: the read-only session on its routes, no session anywhere else. */
function readMcpSession(req: Request): AdminPayload | null | undefined {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return undefined; // not a key: the cookie decides
  if (!mcpKeyMatches(header.slice(7).trim())) return null;
  if (req.method !== "GET") return null;
  const path = (req.originalUrl || req.url).split("?")[0];
  return MCP_READ_ROUTES.some(route => route.test(path)) ? MCP_SESSION : null;
}

async function readSession(req: Request): Promise<AdminPayload | null> {
  const mcp = readMcpSession(req);
  if (mcp !== undefined) return mcp;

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

const cookieOptions = () => ({
  httpOnly: true, sameSite: "lax" as const, domain: cookieDomain(), secure: process.env.NODE_ENV === "production",
});

export function setAuthCookie(res: Response, token: string) {
  res.cookie(COOKIE_NAME, token, { ...cookieOptions(), path: "/", maxAge: TTL * 1000 });
}

export function clearAuthCookie(res: Response) {
  res.clearCookie(COOKIE_NAME, {
    path:   "/",
    domain: cookieDomain(),
    secure: process.env.NODE_ENV === "production",
  });
}

// ── Double authentication ────────────────────────────────────────────────────
// Between the password and the code. Signed with another key: it can never be taken for a session.
const LOGIN_PATH = "/api/admin/auth/login";
const CHALLENGE_COOKIE = "ts_admin_code";
const CHALLENGE_S = 5 * 60;

export async function setChallengeCookie(res: Response, slug: string, payload: AdminPayload) {
  const token = await new SignJWT({ slug, payload }).setProtectedHeader({ alg: "HS256" }).setIssuedAt()
    .setExpirationTime(`${CHALLENGE_S}s`).sign(cleDerivee("login-code"));
  res.cookie(CHALLENGE_COOKIE, token, { ...cookieOptions(), path: LOGIN_PATH, maxAge: CHALLENGE_S * 1000 });
}

export async function readChallengeCookie(req: Request): Promise<{ slug: string; payload: AdminPayload } | null> {
  try {
    const { payload } = await jwtVerify(req.cookies?.[CHALLENGE_COOKIE] ?? "", cleDerivee("login-code"));
    return payload as unknown as { slug: string; payload: AdminPayload };
  } catch {
    return null;
  }
}

export function clearChallengeCookie(res: Response) {
  res.clearCookie(CHALLENGE_COOKIE, { ...cookieOptions(), path: LOGIN_PATH });
}

const deviceCookie = (p: { compte: string; id: number }) => `ts_admin_appareil_${p.compte}_${p.id}`;

export function setDeviceCookie(res: Response, personne: { compte: string; id: number }, jeton: string) {
  res.cookie(deviceCookie(personne), jeton, { ...cookieOptions(), path: LOGIN_PATH, maxAge: APPAREIL_JOURS * 864e5 });
}

export const readDeviceCookie = (req: Request, personne: { compte: string; id: number }): unknown => req.cookies?.[deviceCookie(personne)];
