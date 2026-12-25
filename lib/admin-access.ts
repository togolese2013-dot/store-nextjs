import { hasPageAccess, type AdminPermissions, type ModuleKey } from "@/lib/admin-permissions";

/** One ticked right, written "module:page" (see ADMIN_MODULES). */
export type Right = `${ModuleKey}:${string}`;

/**
 * Who may open something:
 * - a list of rights: administrators, and team members holding any one of them
 * - "signed_in": every account (or the target runs its own, finer check)
 */
export type AccessRule = Right[] | "signed_in" | "admins" | "super_admin";

interface Account {
  role:        string;
  permissions: AdminPermissions | null | undefined;
}

export function isAllowed({ role, permissions }: Account, rule: AccessRule): boolean {
  if (rule === "signed_in" || role === "super_admin") return true;
  if (rule === "super_admin") return false;
  if (role === "admin") return true;
  if (rule === "admins") return false;
  return rule.some(right => {
    const [module, page] = right.split(":") as [ModuleKey, string];
    return hasPageAccess(role, permissions, module, page);
  });
}

interface PageRule {
  title: string;
  rule:  AccessRule;
}

/**
 * Admin pages, keyed by their path under /admin. The most precise entry wins and covers
 * its sub-pages. A page missing from this list is closed to the team: add new pages here.
 */
const PAGE_RULES: Record<string, PageRule> = {
  "":                      { title: "Accueil",               rule: "signed_in" },

  "compte":                { title: "Mon compte",            rule: "signed_in" },

  "products":              { title: "Produits",              rule: ["magasin:products"] },
  "categories":            { title: "Catégories",            rule: ["magasin:categories"] },
  "entrepots":             { title: "Produits externes",     rule: ["magasin:entrepots"] },
  "fournisseurs":          { title: "Fournisseurs",          rule: ["magasin:fournisseurs"] },
  "achats":                { title: "Achats",                rule: ["magasin:achats"] },
  "stock":                 { title: "Stock",                 rule: ["magasin:stock", "magasin:products"] },
  "stock/pending":         { title: "Approbations de stock", rule: "admins" },

  // These four pages show their own message
  "ventes":                { title: "Ventes",                rule: "signed_in" },
  "ventes/nouvelle":       { title: "Créer une vente",       rule: ["boutique:create_vente"] },
  "objectifs":             { title: "Objectifs",             rule: ["boutique:objectifs"] },
  "packs":                 { title: "Packs",                 rule: ["boutique:packs"] },
  "presence":              { title: "Présence",              rule: ["boutique:presence"] },
  "finance":               { title: "Finance",               rule: "signed_in" },
  "creances":              { title: "Créances",              rule: "signed_in" },
  "whatsapp-campagne":     { title: "Campagnes WhatsApp",    rule: "signed_in" },
  "proforma":              { title: "Proforma",              rule: ["boutique:proforma"] },
  "stock-boutique":        { title: "Stock boutique",        rule: ["boutique:stock-boutique"] }, // and its labels
  "livraisons":            { title: "Livraisons",            rule: ["boutique:livraisons", "boutique:livreurs"] },
  "boutique-clients":      { title: "Clients boutique",      rule: ["boutique:boutique-clients"] },
  "relances-clients":      { title: "À relancer",            rule: ["boutique:boutique-clients"] },
  "boutique-segmentation": { title: "Segmentation",          rule: ["boutique:boutique-segmentation"] },
  "whatsapp":              { title: "WhatsApp",              rule: ["boutique:whatsapp"] },
  "commerciaux":           { title: "Commerciaux",           rule: ["boutique:commerciaux"] },
  "boutique-stats":        { title: "Statistiques",          rule: ["boutique:boutique-stats"] },
  "tombola":               { title: "Tombola",               rule: ["boutique:tombola"] },

  "store":                 { title: "Dashboard Store",       rule: ["store:store"] },
  "orders":                { title: "Commandes",             rule: ["store:orders"] },
  "coupons":               { title: "Coupons",               rule: ["store:coupons"] },
  "reviews":               { title: "Avis clients",          rule: ["store:reviews"] },
  "paiements":             { title: "Paiements échelonnés",  rule: ["store:paiements"] },
  "verifications":         { title: "Vérifications KYC",     rule: ["store:verifications"] },
  "settings/delivery":     { title: "Zones de livraison",    rule: ["store:settings/delivery"] },
  "settings/payment":      { title: "Paiements config",      rule: ["store:settings/payment"] },
  // Ticked under CRM, but shown in the Store menu to those who have the whole module
  "parrainage":            { title: "Parrainage",            rule: ["crm:parrainage", "store:parrainage"] },

  "crm":                   { title: "Clients",               rule: ["crm:crm"] },
  "serena":                { title: "Conversations Séréna",  rule: ["crm:serena"] },
  "fidelite":              { title: "Fidélité",              rule: ["crm:fidelite"] },
  "newsletter":            { title: "Newsletter",            rule: ["crm:newsletter"] },
  "comptes-clients":       { title: "Comptes clients",       rule: ["crm:comptes-clients"] },
  "social":                { title: "Réseaux Sociaux",       rule: ["crm:social"] },

  "config":                { title: "Administration",        rule: ["admin:analytics", "admin:rapports", "admin:tendances"] },
  "analytics":             { title: "Analytics site",        rule: ["admin:analytics"] },
  "rapports":              { title: "Rapports",              rule: ["admin:rapports"] },
  "tendances":             { title: "Tendances ventes",      rule: ["admin:tendances"] },
  "assistant":             { title: "Assistant IA",          rule: "admins" },
  "settings":              { title: "Réglages",              rule: "admins" },
  "journal":               { title: "Historique",            rule: "admins" },
  "users":                 { title: "Utilisateurs",          rule: "super_admin" },
};

/** Page shown (by rewrite, see middleware.ts) in place of one the account may not open. */
export const DENIED_PATH = "/admin/acces-refuse";

function findPageRule(pathname: string): PageRule | null {
  let path: string;
  try { path = decodeURIComponent(pathname); } catch { return null; }
  if (!path.startsWith("/admin")) return null;
  const parts = path.split("/").slice(2).filter(Boolean);
  if (!parts.length) return PAGE_RULES[""];
  for (let n = parts.length; n > 0; n--) {
    const key = parts.slice(0, n).join("/");
    if (Object.hasOwn(PAGE_RULES, key)) return PAGE_RULES[key];
  }
  return null;
}

export function canOpenPage(account: Account, pathname: string): boolean {
  return isAllowed(account, findPageRule(pathname)?.rule ?? "admins");
}

/** Title of a refused page, and the right to ask for (null when no right opens it). */
export function describePage(pathname: string): { title: string; permission: string | null } {
  const page = findPageRule(pathname);
  if (!page) return { title: "Accès refusé", permission: null };
  return { title: page.title, permission: Array.isArray(page.rule) ? page.title : null };
}
