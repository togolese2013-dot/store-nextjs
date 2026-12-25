import type { AccessRule } from "./admin-access";
import type { Domaine } from "./journal-regles";

export type TypeNotification = "commande" | "message" | "remise" | "stock" | "securite"
  | "act_ventes" | "act_argent" | "act_stock" | "act_presence" | "act_autres";

/** Notifications sent to the phones and computers of the team, and who may receive each. */
export const NOTIFICATIONS: Record<TypeNotification, { label: string; rule: AccessRule }> = {
  commande: { label: "Nouvelle commande",     rule: ["store:orders"] },
  message:  { label: "Message WhatsApp",      rule: ["boutique:whatsapp"] },
  remise:   { label: "Remise à valider",      rule: "admins" },
  stock:    { label: "Stock bas en boutique", rule: ["boutique:stock-boutique"] },
  securite: { label: "Alerte de sécurité",    rule: "admins" },
  // What the others do in the admin
  act_ventes:   { label: "Activité : ventes et proformas",        rule: "admins" },
  act_argent:   { label: "Activité : encaissements et dépenses",  rule: "admins" },
  act_stock:    { label: "Activité : stock et produits",          rule: "admins" },
  act_presence: { label: "Activité : présence",                   rule: "admins" },
  act_autres:   { label: "Activité : clients, commandes, équipe", rule: "admins" },
};

/** Already told by a notification of its own. */
const DEJA_DITES = ["post /orders", "post /ventes/remises"];

/** Notification of an action of the history, and the page where to see it. Null: none. */
export function activiteDe(action: string, domaine: Domaine): { type: TypeNotification; url: string } | null {
  if (DEJA_DITES.includes(action) || domaine === "alertes" || domaine === "connexions") return null;
  if (action.includes(" /presence/")) return { type: "act_presence", url: "/admin/presence" };
  switch (domaine) {
    case "ventes":   return { type: "act_ventes", url: "/admin/ventes" };
    case "argent":   return { type: "act_argent", url: "/admin/finance" };
    case "stock":
    case "produits": return { type: "act_stock",  url: "/admin/journal" };
    default:         return { type: "act_autres", url: "/admin/journal" };
  }
}

export const isTypeNotification = (value: unknown): value is TypeNotification =>
  typeof value === "string" && Object.hasOwn(NOTIFICATIONS, value);
