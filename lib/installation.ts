// Whether the admin can be put on the home screen of this device, and how.

/** `directe`: the browser offers it itself. `iphone`: by hand, from the share menu. `manuelle`: from the menu of the browser. */
export type Installation = "installee" | "directe" | "iphone" | "manuelle";

/** Chrome and Edge only, not in the types of TypeScript */
interface InvitationEvent extends Event { prompt: () => Promise<{ outcome: "accepted" | "dismissed" }> }

let invitation: InvitationEvent | null = null;
let installee = false;
const abonnes = new Set<() => void>();
const prevenir = () => abonnes.forEach(f => f());

if (typeof window !== "undefined") {
  // Sent once, soon after the page opens: kept for the button
  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    invitation = event as InvitationEvent;
    prevenir();
  });
  window.addEventListener("appinstalled", () => { installee = true; invitation = null; prevenir(); });
}

/** Opened from its icon, not in a browser tab */
export const depuisIcone = () => window.matchMedia("(display-mode: standalone)").matches
  || (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** An iPad says it is a Mac, but has a touch screen */
export const estIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

export function lireInstallation(): Installation {
  if (installee || depuisIcone()) return "installee";
  if (invitation) return "directe";
  return estIOS() ? "iphone" : "manuelle";
}

/** Calls back when it changes. Returns the function that stops it. */
export function suivreInstallation(f: () => void): () => void {
  abonnes.add(f);
  return () => { abonnes.delete(f); };
}

/** To call from a click. The browser asks for the confirmation itself. */
export async function installer(): Promise<void> {
  const demande = invitation;
  if (!demande) return;
  invitation = null; // may be used once only
  try {
    const { outcome } = await demande.prompt();
    if (outcome === "accepted") installee = true;
  } catch { /* refused by the browser: its own menu is left */ }
  prevenir();
}
