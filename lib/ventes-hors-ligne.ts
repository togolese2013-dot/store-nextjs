import type { Brouillon } from "./vente-brouillon";

// Sales made without internet: kept on this device, then sent. The key of each sale
// (payload.cle) makes a second sending harmless.

export interface VenteGardee {
  vendeur:   string; // account that made it: only that account may send it
  payload:   { cle: string; client_nom: string; total: number; note?: string } & Record<string, unknown>;
  brouillon: Brouillon;
  date:      string;
  erreur:    string | null; // refused by the server: to be corrected by the seller
}

const KEY = "ventes-hors-ligne", CHANGE = "ventes-hors-ligne-change", SENT = "ventes-hors-ligne-sent";

export interface VenteEnvoyee { cle: string; id: number; reference: string }

export function lireVentes(): VenteGardee[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Throws when the device refuses (storage full or private browsing): the sale is then not kept. */
function ecrire(list: VenteGardee[]): void {
  localStorage.setItem(KEY, JSON.stringify(list));
  window.dispatchEvent(new Event(CHANGE));
}

export function garderVente(vente: VenteGardee): void {
  ecrire([...lireVentes().filter(v => v.payload.cle !== vente.payload.cle), vente]);
}

export function retirerVente(cle: string): void {
  const list = lireVentes();
  if (list.some(v => v.payload.cle === cle)) ecrire(list.filter(v => v.payload.cle !== cle));
}

export function suivreVentes(onChange: () => void): () => void {
  window.addEventListener(CHANGE, onChange);
  window.addEventListener("storage", onChange); // other tabs
  return () => { window.removeEventListener(CHANGE, onChange); window.removeEventListener("storage", onChange); };
}

/** Called for each kept sale, once the server has saved it. */
export function suivreEnvois(onSent: (vente: VenteEnvoyee) => void): () => void {
  const listener = (e: Event) => onSent((e as CustomEvent<VenteEnvoyee>).detail);
  window.addEventListener(SENT, listener);
  return () => window.removeEventListener(SENT, listener);
}

/** Null when the server could not be reached: the sale may or may not have been saved. */
export async function posterVente(payload: unknown): Promise<Response | null> {
  try {
    const res = await fetch("/api/admin/ventes/factures", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(25_000),
    });
    return [502, 503, 504].includes(res.status) ? null : res;
  } catch {
    return null;
  }
}

let sending = false;

/** Sends the kept sales one by one. Returns a message when it had to stop. */
export async function envoyerVentes(vendeur: string): Promise<{ envoyees: number; message: string }> {
  if (sending) return { envoyees: 0, message: "" };
  sending = true;
  let envoyees = 0;
  try {
    for (const vente of lireVentes().filter(v => v.vendeur === vendeur && !v.erreur)) {
      const { cle, note } = vente.payload;
      const quand = new Date(vente.date).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
      const res = await posterVente({ ...vente.payload, note: [note, `Vente faite hors ligne le ${quand}`].filter(Boolean).join("\n") });
      if (!res) return { envoyees, message: "Toujours pas de connexion." };
      if (res.ok) {
        retirerVente(cle); envoyees++;
        const { id, reference } = await res.json().catch(() => ({ id: null, reference: "" }));
        if (id) window.dispatchEvent(new CustomEvent<VenteEnvoyee>(SENT, { detail: { cle, id, reference } }));
        continue;
      }
      if (res.status === 401) return { envoyees, message: "Session expirée : reconnectez-vous pour envoyer les ventes." };
      if (res.status === 429 || res.status >= 500) return { envoyees, message: "Le serveur ne répond pas bien. Réessayez dans un moment." };
      const { error } = await res.json().catch(() => ({ error: null }));
      // Corrected or removed meanwhile in another tab: leave it alone
      if (lireVentes().some(v => v.payload.cle === cle)) garderVente({ ...vente, erreur: error ?? "Refusée par le serveur." });
    }
    return { envoyees, message: "" };
  } finally {
    sending = false;
  }
}
