import express from "express";
import { handle, parseJour, parseMois, requireId } from "../../lib/handle";
import { actorOf, parseText } from "../../lib/ventes-input";
import type { AdminPayload } from "../../lib/auth";
import { CreanceError } from "@/lib/creances";
import { corrigerJour, getPresences, pointerArrivee, pointerDepart, setHoraires, type Qui } from "@/lib/presence";
import { isHeure, JOURS, type Presence, type Semaine } from "@/lib/presence-regles";

// Attendance. Who may call what is set in lib/admin-policy.ts; a team member only gets their own days.

const router = express.Router();

function moi(session: AdminPayload): Qui {
  const { id, compte } = actorOf(session);
  if (!id || !compte) throw new CreanceError("Compte invalide.", 403);
  return { id, compte };
}

function parseQui(body: Record<string, unknown>): Qui {
  if (body.compte !== "admin" && body.compte !== "staff") throw new CreanceError("Personne invalide.");
  return { id: requireId(body.id), compte: body.compte };
}

function parseHeure(value: unknown, label: string): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (!isHeure(value)) throw new CreanceError(`${label} invalide.`);
  return value;
}

function parseSemaine(value: unknown): Semaine {
  if (!Array.isArray(value) || value.length !== JOURS.length) throw new CreanceError("Horaires invalides.");
  return value.map((jour, i) => {
    if (jour === null) return null;
    if (!Array.isArray(jour) || jour.length !== 2 || !isHeure(jour[0]) || !isHeure(jour[1])) throw new CreanceError(`${JOURS[i]} : heures invalides.`);
    if (jour[1] <= jour[0]) throw new CreanceError(`${JOURS[i]} : la fin doit être après le début.`);
    return [jour[0], jour[1]];
  });
}

const dire = (p: Pick<Presence, "arrivee" | "depart" | "conge"> | null) =>
  p?.conge ? "congé" : p?.arrivee ? `${p.arrivee} à ${p.depart ?? "?"}` : "rien";

router.get("/api/admin/presence", handle((req, session) =>
  getPresences(parseMois(req.query.mois), actorOf(session).admin ? undefined : moi(session))));

for (const [path, pointer] of [["arrivee", pointerArrivee], ["depart", pointerDepart]] as const) {
  router.post(`/api/admin/presence/${path}`, handle(async (_req, session, res) => {
    const heure = await pointer(moi(session));
    res.locals.journal = { details: [heure] };
    return { heure };
  }));
}

router.put("/api/admin/presence/jour", handle(async (req, session, res) => {
  const body = req.body ?? {};
  const data = {
    jour: parseJour(body.jour), arrivee: parseHeure(body.arrivee, "Heure d'arrivée"), depart: parseHeure(body.depart, "Heure de départ"),
    conge: body.conge === true, motif: parseText(body.motif, 255),
  };
  const { nom, avant } = await corrigerJour(parseQui(body), data, actorOf(session).nom);
  res.locals.journal = {
    cible: nom, details: [`${data.jour.split("-").reverse().join("/")} : ${dire(avant)} → ${dire(data)}`, ...(data.motif ? [`Motif : ${data.motif}`] : [])],
  };
}));

router.put("/api/admin/presence/horaires", handle(async (req, _session, res) => {
  const body    = req.body ?? {};
  const depuis  = parseJour(body.depuis), semaine = parseSemaine(body.semaine);
  const { nom } = await setHoraires(parseQui(body), depuis, semaine);
  res.locals.journal = {
    cible: nom, details: [`À partir du ${depuis.split("-").reverse().join("/")}`, ...semaine.map((j, i) => `${JOURS[i]} : ${j ? `${j[0]} à ${j[1]}` : "repos"}`)],
  };
}));

export default router;
