import { hasPageAccess, type AdminPermissions } from "@/lib/admin-permissions";

// Who has a till of their own. Safe on both sides: no database access here.

/** Any right that lets someone take or give back cash opens that person's own till. */
const RIGHTS = ["finance", "cloture_caisse", "create_vente", "add_paiement", "retour_vente", "edit_vente"];

/** Team members only: administrators cash into the main till. */
export function hasCaisse(role: string, permissions: AdminPermissions | null | undefined): boolean {
  return role === "staff" && RIGHTS.some(right => hasPageAccess(role, permissions, "boutique", right));
}

/** Till of the person who records an entry: a team member id, or null for the main till. */
export const caisseOf = (actor: { id: number | null; compte?: "admin" | "staff" }): number | null =>
  actor.compte === "staff" ? actor.id : null;
