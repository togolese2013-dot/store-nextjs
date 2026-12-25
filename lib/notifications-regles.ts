import type { AccessRule } from "./admin-access";

export type TypeNotification = "commande" | "message" | "remise" | "stock" | "securite";

/** Notifications sent to the phones and computers of the team, and who may receive each. */
export const NOTIFICATIONS: Record<TypeNotification, { label: string; rule: AccessRule }> = {
  commande: { label: "Nouvelle commande",     rule: ["store:orders"] },
  message:  { label: "Message WhatsApp",      rule: ["boutique:whatsapp"] },
  remise:   { label: "Remise à valider",      rule: "admins" },
  stock:    { label: "Stock bas en boutique", rule: ["boutique:stock-boutique"] },
  securite: { label: "Alerte de sécurité",    rule: "admins" },
};

export const isTypeNotification = (value: unknown): value is TypeNotification =>
  typeof value === "string" && Object.hasOwn(NOTIFICATIONS, value);
