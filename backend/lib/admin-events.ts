import { EventEmitter } from "events";
import { invalidateVentesStats } from "@/lib/admin-db";

declare global {
  // eslint-disable-next-line no-var
  var __adminEmitter: EventEmitter | undefined;
}

export const adminEmitter: EventEmitter =
  globalThis.__adminEmitter ??
  (globalThis.__adminEmitter = new EventEmitter().setMaxListeners(200));

export type AdminEventType =
  | "stock" | "achat" | "vente" | "commande" | "produit" | "finance" | "livraison" | "message" | "creance" | "remise";

export function emitAdminEvent(type: AdminEventType, payload?: Record<string, unknown>) {
  // The screens reload their figures on this event: never the ones kept from before
  if (type === "finance" || type === "vente" || type === "commande") invalidateVentesStats();
  adminEmitter.emit("admin", { type, ts: Date.now(), ...(payload ?? {}) });
}
