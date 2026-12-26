import { listCaisses, noterRappel } from "@/lib/caisses";
import { formatPrice } from "@/lib/db";
import { notifier } from "./notifications";

// Tells each seller to hand the money over before the end of their own week, then once more the
// day after, this time with the administrators. The till shows the same reminder on screen.

const TOUTES_LES = 5 * 60 * 1000;
const HEURE_RELANCE = 9; // Togo is on UTC, like the server

export async function rappeler(): Promise<void> {
  for (const { id, nom, rappel } of await listCaisses()) {
    if (id === null || !rappel || rappel.montant < 0.01) continue;
    if (rappel.retard && new Date().getUTCHours() < HEURE_RELANCE) continue;
    if (!await noterRappel(id, rappel.semaine, rappel.retard ? "retard" : "fin")) continue;

    const montant = formatPrice(rappel.montant), tag = `caisse-${id}-${rappel.semaine}`;
    await notifier("caisse", {
      titre: rappel.retard ? "Argent pas encore remis" : "Remettez l'argent de la semaine",
      texte: `${montant} dans votre caisse.${rappel.cloture ? " Pensez aussi à la clôturer." : ""}`,
      url: "/admin/finance", tag,
    }, undefined, p => p.compte === "staff" && p.id === id);
    if (rappel.retard) {
      await notifier("caisse", { titre: `${nom.trim()} n'a pas remis l'argent`, texte: `${montant} de la semaine terminée sont encore dans sa caisse.`, url: "/admin/finance", tag },
        undefined, p => p.compte === "admin");
    }
  }
}

export function startRappelsCaisse(): void {
  let enCours = false;
  const run = async () => {
    if (enCours) return;
    enCours = true;
    try { await rappeler(); } catch (err) { console.error("[rappels-caisse]", err); } finally { enCours = false; }
  };
  run();
  setInterval(run, TOUTES_LES).unref();
}
