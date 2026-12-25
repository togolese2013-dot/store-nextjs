import express from "express";
import { createReadStream, existsSync } from "fs";
import { join } from "path";
import { CreanceError } from "@/lib/creances";
import { noterAction } from "@/lib/journal";
import { getSession, isAdminRole, type AdminPayload } from "../../lib/auth";
import { handle } from "../../lib/handle";
import { notifier } from "../../lib/notifications";
import {
  derniereCopieExterne, DOSSIER, HEURE, lister, nomValide, nuitManquante, reprendreAnciennes, sauvegarder,
} from "../../lib/sauvegardes";

const router = express.Router();

const COOLDOWN_MS    = 60 * 1000;
const CHECK_EVERY_MS = 10 * 60 * 1000;
/** After this many days without an outside copy, the administrators are told */
const COPIE_JOURS    = 7;

let lastManual = 0;
let lastError: { date: string; message: string } | null = null;

function requireAdmin(session: AdminPayload) {
  if (!isAdminRole(session)) throw new CreanceError("Accès refusé.", 403);
}

function envoyer(res: express.Response, filename: string) {
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Content-Type", "application/gzip");
  createReadStream(join(DOSSIER, filename)).on("error", err => res.destroy(err)).pipe(res);
}

router.post("/api/admin/backup", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!isAdminRole(session)) return res.status(403).json({ error: "Accès refusé." });
  const wait = Math.ceil((lastManual + COOLDOWN_MS - Date.now()) / 1000);
  if (wait > 0) return res.status(429).json({ error: `Attendez ${wait} s avant la prochaine sauvegarde.` });
  lastManual = Date.now();
  try {
    envoyer(res, (await sauvegarder(false)).filename);
  } catch (err) {
    console.error("[backup] manual copy failed:", err);
    res.status(500).json({ error: "La sauvegarde a échoué. Les précédentes sont toujours là." });
  }
});

router.get("/api/admin/backups", handle(async (_req, session) => {
  requireAdmin(session);
  const backups = await lister();
  return { backups, heure: HEURE, derniereNuit: backups.find(b => b.auto)?.createdAt ?? null, copieExterne: await derniereCopieExterne(), erreur: lastError };
}));

router.get("/api/admin/backups/:filename", async (req, res) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Non autorisé." });
  if (!isAdminRole(session)) return res.status(403).json({ error: "Accès refusé." });
  const { filename } = req.params;
  if (!nomValide(filename)) return res.status(400).json({ error: "Nom de fichier invalide." });
  if (!existsSync(join(DOSSIER, filename))) return res.status(404).json({ error: "Fichier introuvable." });
  // The whole database leaves the server: written down before, not after
  try {
    await noterAction({
      compte: "admin", auteur_id: Number(session.id), auteur_nom: session.nom || session.username,
      domaine: "reglages", action: "get /backups/:filename", cible: filename, details: [],
    });
  } catch (err) {
    console.error("[backup] download not noted:", err);
    return res.status(500).json({ error: "Téléchargement impossible pour le moment, réessayez." });
  }
  envoyer(res, filename);
});

async function chaqueNuit(): Promise<void> {
  if (!nuitManquante(await lister(), new Date())) return;
  const now = new Date().toISOString();
  try {
    const { filename, size } = await sauvegarder(true);
    lastError = null;
    console.log(`[backup] ${filename} (${Math.round(size / 1024)} KB)`);
  } catch (err) {
    console.error("[backup] night copy failed:", err);
    // Tried again every ten minutes, told once a day
    const told = lastError?.date.slice(0, 10) === now.slice(0, 10);
    lastError = { date: now, message: "La dernière sauvegarde automatique a échoué." };
    if (!told) await notifier("securite", { titre: "Sauvegarde échouée", texte: "La sauvegarde de cette nuit n'a pas pu être faite. Nouvel essai toutes les 10 minutes.", url: "/admin/settings", tag: "sauvegarde" });
    return;
  }
  const copie = await derniereCopieExterne();
  if (copie && Date.now() - Date.parse(copie) > COPIE_JOURS * 864e5) {
    await notifier("securite", { titre: "Copie extérieure en retard", texte: `Aucune copie hors du serveur depuis plus de ${COPIE_JOURS} jours.`, url: "/admin/settings", tag: "copie" });
  }
}

/** Catches up at the next start when the server was off at the usual time. */
export async function startSauvegardes(): Promise<void> {
  await reprendreAnciennes();
  const run = () => chaqueNuit().catch(err => console.error("[backup]", err));
  setTimeout(run, 60 * 1000).unref(); // the tables are being checked at start
  setInterval(run, CHECK_EVERY_MS).unref();
}

export default router;
