import express from "express";
import { handle, parseJour } from "../../lib/handle";
import { parseId } from "../../lib/ventes-input";
import { CreanceError } from "@/lib/creances";
import { getJournal, listPersonnes } from "@/lib/journal";
import { verifierChaine } from "@/lib/journal-chaine";
import { isDomaine } from "@/lib/journal-regles";

// History of actions, for administrators (lib/admin-policy.ts).

const router = express.Router();
const LIMIT  = 50;

router.get("/api/admin/journal", handle(async req => {
  const { auteur, domaine, du, au, offset } = req.query;
  let qui = null;
  if (auteur) {
    const [compte, id] = String(auteur).split("_");
    if (compte !== "admin" && compte !== "staff") throw new CreanceError("Personne invalide.");
    qui = { compte, id: parseId(id) ?? 0 } as const;
  }
  const debut = Number(offset) || 0;
  return {
    ...(await getJournal({
      auteur: qui, domaine: isDomaine(domaine) ? domaine : null, du: du ? parseJour(du) : null, au: au ? parseJour(au) : null,
      offset: Number.isSafeInteger(debut) && debut > 0 ? debut : 0, limit: LIMIT,
    })),
    limit: LIMIT, personnes: await listPersonnes(),
  };
}));

/** Reads the whole chain again: only on demand. */
router.get("/api/admin/journal/verification", handle(async () => {
  const [actions, connexions] = await Promise.all([verifierChaine("journal_actions"), verifierChaine("security_logs")]);
  return { lignes: actions.lignes + connexions.lignes, rupture: actions.rupture ?? connexions.rupture, verrou: actions.verrou && connexions.verrou };
}));

export default router;
