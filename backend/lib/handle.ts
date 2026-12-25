import type express from "express";
import { CreanceError } from "@/lib/creances";
import { getSession, type AdminPayload } from "./auth";
import { parseId } from "./ventes-input";

// Shared by the admin routes. Who may call what is set in lib/admin-policy.ts.

/** Answers with what `run` returns; every failure ends in a response, never in a crash. */
export function handle(run: (req: express.Request, session: AdminPayload, res: express.Response) => Promise<unknown>) {
  return async (req: express.Request, res: express.Response) => {
    try {
      const session = await getSession(req);
      if (!session) return res.status(401).json({ error: "Non autorisé." });
      res.json((await run(req, session, res)) ?? { ok: true });
    } catch (err) {
      if (err instanceof CreanceError) return res.status(err.status).json({ error: err.message });
      console.error(`[${req.method} ${req.path}]`, err);
      res.status(500).json({ error: "Erreur serveur." });
    }
  };
}

/** Administrators and team members are in two tables, where the same number may exist. */
export const personneOf = (session: AdminPayload) => ({ compte: session.role === "staff" ? "staff" as const : "admin" as const, id: Number(session.id) });

export function requireId(value: unknown): number {
  const id = parseId(value);
  if (!id) throw new CreanceError("Identifiant invalide.");
  return id;
}

/** "2026-12" */
export function parseMois(value: unknown): string {
  if (typeof value !== "string" || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(value)) throw new CreanceError("Mois invalide.");
  return value;
}

/** "2026-12-25", refused when the day does not exist */
export function parseJour(value: unknown): string {
  if (typeof value !== "string" || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) throw new CreanceError("Date invalide.");
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new CreanceError("Date invalide.");
  return value;
}
