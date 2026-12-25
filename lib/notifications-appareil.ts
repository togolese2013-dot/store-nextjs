import { sendJson } from "./send-json";

// Notifications of this device. The browser keeps the subscription, the server its address.
// They are shown by public/sw-vente.js, even when the admin is closed.

// A device may be shared: it remembers who turned them on. Signing out only pauses them, and
// they start again when the same person signs in.

const URL_APPAREIL = "/api/admin/notifications/appareil";
const CLE_COMPTES  = "notifications_comptes";

/** "admin_3", "staff_12": administrators and team members may have the same number */
export type CompteAppareil = `${"admin" | "staff"}_${number}`;
export const compteAppareil = (role: string, id: number): CompteAppareil => `${role === "staff" ? "staff" : "admin"}_${id}`;

/** Null: turned on before this list existed, the server knows for whom */
function lireComptes(): string[] | null {
  try {
    const liste: unknown = JSON.parse(localStorage.getItem(CLE_COMPTES) ?? "null");
    return Array.isArray(liste) ? liste.filter(c => typeof c === "string") : null;
  } catch { return null; }
}
function retenir(compte: CompteAppareil, oui: boolean): string[] {
  const liste = (lireComptes() ?? []).filter(c => c !== compte);
  if (oui) liste.push(compte);
  try { localStorage.setItem(CLE_COMPTES, JSON.stringify(liste)); } catch { /* storage refused: asked again next time */ }
  return liste;
}

/** `installer`: iPhone and iPad only allow them once the admin is on the home screen */
export type EtatAppareil = "actif" | "coupe" | "bloque" | "installer" | "impossible";

let actif = false;
/** The pages then leave the system notification to the service worker, so that it shows once */
export const notifiePar = { get serviceWorker() { return actif; } };

const possible = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function abonnement(): Promise<PushSubscription | null> {
  if (!possible()) return null;
  return (await (await navigator.serviceWorker.getRegistration("/admin"))?.pushManager.getSubscription()) ?? null;
}

export async function lireEtat(compte: CompteAppareil): Promise<EtatAppareil> {
  if (!possible()) {
    // An iPad says it is a Mac, but has a touch screen
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    return ios ? "installer" : "impossible";
  }
  if (Notification.permission === "denied") return "bloque";
  const mien = lireComptes()?.includes(compte) ?? true;
  return Notification.permission === "granted" && mien && await abonnement() ? "actif" : "coupe";
}

const octets = (cle: string) => Uint8Array.from(atob(cle.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));

/** Subscribes the browser and gives its address to the server. */
async function abonner(cle: string): Promise<string | null> {
  await navigator.serviceWorker.register("/sw-vente.js", { scope: "/admin" });
  const { pushManager } = await navigator.serviceWorker.ready;
  await (await pushManager.getSubscription())?.unsubscribe(); // may have been made with another key
  const nouveau = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: octets(cle) });
  const { error } = await sendJson(URL_APPAREIL, "POST", { abonnement: nouveau.toJSON(), demande: true });
  if (error) await nouveau.unsubscribe();
  return error || null;
}

/** To call from a click: browsers refuse to ask otherwise. Returns the error to show, or null. */
export async function activer(cle: string, compte: CompteAppareil): Promise<string | null> {
  if (await Notification.requestPermission() !== "granted") return "Autorisez les notifications dans les réglages du navigateur, puis réessayez.";
  try {
    const error = await abonner(cle);
    if (error) return error;
    retenir(compte, true);
    actif = true;
    return null;
  } catch {
    return "Cet appareil n'a pas pu être activé. Réessayez.";
  }
}

/** The server forgets this device. When it cannot be told, the browser stops receiving instead. */
async function retirer(garderAbonnement: boolean): Promise<void> {
  actif = false;
  const courant = await abonnement();
  if (!courant) return;
  const dit = sendJson(URL_APPAREIL, "DELETE", { endpoint: courant.endpoint }).then(({ error }) => !error, () => false);
  const ok  = await Promise.race([dit, new Promise<boolean>(done => setTimeout(() => done(false), 3000))]);
  if (!ok || !garderAbonnement) await courant.unsubscribe();
}

/** Before signing out: nothing is received until the same person signs in again. Never blocks the way out. */
export async function mettreEnPause(): Promise<void> {
  try { await retirer(true); } catch { /* the server drops the address at the next failed sending */ }
}

/** Turned off by the person: stays off after signing in again. */
export async function quitterAppareil(compte: CompteAppareil): Promise<void> {
  try { await retirer(retenir(compte, false).length > 0); } catch { /* same */ }
}

/** At each opening: starts ours again, or stops the ones left here by somebody else. */
export async function verifierAppareil(compte: CompteAppareil): Promise<void> {
  try {
    if (!possible() || Notification.permission !== "granted") return;
    const demande = lireComptes()?.includes(compte) ?? false;
    const courant = await abonnement();
    if (!courant) {
      if (!demande) return;
      // Given up by the browser, or signed out without internet
      const res = await fetch("/api/admin/notifications", { cache: "no-store" });
      const cle = res.ok ? (await res.json()).cle : null;
      if (cle && !await abonner(cle)) actif = true;
      return;
    }
    const { error, data } = await sendJson(URL_APPAREIL, "POST", { abonnement: courant.toJSON(), demande });
    if (error) return;
    actif = data.actif === true;
    if (actif) retenir(compte, true);
  } catch { /* tried again at the next opening */ }
}
