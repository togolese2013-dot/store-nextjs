import { sendJson } from "./send-json";

// Notifications of this device. The browser keeps the subscription, the server its address.
// They are shown by public/sw-vente.js, even when the admin is closed.

const URL_APPAREIL = "/api/admin/notifications/appareil";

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

export async function lireEtat(): Promise<EtatAppareil> {
  if (!possible()) {
    // An iPad says it is a Mac, but has a touch screen
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    return ios ? "installer" : "impossible";
  }
  if (Notification.permission === "denied") return "bloque";
  return Notification.permission === "granted" && await abonnement() ? "actif" : "coupe";
}

const octets = (cle: string) => Uint8Array.from(atob(cle.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));

/** To call from a click: browsers refuse to ask otherwise. Returns the error to show, or null. */
export async function activer(cle: string): Promise<string | null> {
  if (await Notification.requestPermission() !== "granted") return "Autorisez les notifications dans les réglages du navigateur, puis réessayez.";
  try {
    await navigator.serviceWorker.register("/sw-vente.js", { scope: "/admin" });
    const { pushManager } = await navigator.serviceWorker.ready;
    await (await pushManager.getSubscription())?.unsubscribe(); // may have been made with another key
    const nouveau = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: octets(cle) });
    const { error } = await sendJson(URL_APPAREIL, "POST", { abonnement: nouveau.toJSON(), demande: true });
    if (error) { await nouveau.unsubscribe(); return error; }
    actif = true;
    return null;
  } catch {
    return "Cet appareil n'a pas pu être activé. Réessayez.";
  }
}

/** Also called before signing out: devices are shared. Never blocks the way out. */
export async function quitterAppareil(): Promise<void> {
  try {
    const courant = await abonnement();
    actif = false;
    if (!courant) return;
    await Promise.race([
      Promise.allSettled([sendJson(URL_APPAREIL, "DELETE", { endpoint: courant.endpoint }), courant.unsubscribe()]),
      new Promise(done => setTimeout(done, 3000)),
    ]);
  } catch { /* the server drops the address at the next failed sending */ }
}

/** At each opening: stops the notifications left here by somebody else, and keeps ours up to date. */
export async function verifierAppareil(): Promise<void> {
  try {
    const courant = await abonnement();
    if (!courant || Notification.permission !== "granted") return;
    const { error, data } = await sendJson(URL_APPAREIL, "POST", { abonnement: courant.toJSON() });
    if (error) return;
    if (data.actif) actif = true;
    else await courant.unsubscribe();
  } catch { /* tried again at the next opening */ }
}
