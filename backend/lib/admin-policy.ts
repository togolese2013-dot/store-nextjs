import express from "express";
import type { Request, Response, NextFunction } from "express";
import { isAllowed, type AccessRule } from "@/lib/admin-access";
import { getSession } from "./auth";
import { suivre } from "./journal";

type Method = "get" | "post" | "put" | "patch" | "delete";

/** "own": the route signs people in itself or runs a finer check, nothing is checked here. */
type RouteRule = AccessRule | "own";

const PRODUCTS: AccessRule       = ["magasin:products"];
const PRODUCT_SCREENS: AccessRule = ["magasin:products", "magasin:entrepots"];
const CATEGORIES: AccessRule     = ["magasin:categories"];
const STOCK: AccessRule          = ["magasin:stock", "magasin:products"];
const ACHATS: AccessRule         = ["magasin:achats"];
const COMMERCIAUX: AccessRule    = ["boutique:commerciaux"];
const LIVRAISONS: AccessRule     = ["boutique:livraisons", "boutique:livreurs"];
const CLIENTS: AccessRule        = ["boutique:boutique-clients"];
const TOMBOLA: AccessRule        = ["boutique:tombola"];
const ORDERS: AccessRule         = ["store:orders"];
const PLANS: AccessRule          = ["store:paiements"];
const PLANS_IN_ORDERS: AccessRule = ["store:paiements", "store:orders"];
const VERIFICATIONS: AccessRule  = ["store:verifications"];
const CRM: AccessRule            = ["crm:crm"];

/**
 * Every /api/admin route and who may call it. The first matching line wins, so fixed paths
 * come before the ones with a parameter. A route missing from this list is closed to the
 * team: add new routes here. Rights shared by several screens list each of them.
 */
export const ADMIN_ROUTES: [Method, string, RouteRule][] = [
  // Signing in and out, own password
  ["post",   "/auth/login",                        "own"],
  ["post",   "/auth/login/code",                   "own"],
  ["post",   "/auth/logout",                       "own"],
  ["post",   "/auth/refresh",                      "own"],
  ["get",    "/auth/me",                           "own"],
  ["patch",  "/auth/change-password",              "own"],

  // Own devices, choices and double authentication
  ["get",    "/compte/double-auth",                "signed_in"],
  ["post",   "/compte/double-auth/preparer",       "signed_in"],
  ["post",   "/compte/double-auth/activer",        "signed_in"],
  ["delete", "/compte/double-auth",                "signed_in"],
  ["get",    "/notifications",                     "signed_in"],
  ["put",    "/notifications",                     "signed_in"],
  ["post",   "/notifications/appareil",            "signed_in"],
  ["delete", "/notifications/appareil",            "signed_in"],
  ["post",   "/notifications/essai",               "signed_in"],

  // Live updates (filtered per account in the route)
  ["get",    "/sse",                               "own"],
  ["get",    "/events",                            "own"],
  ["get",    "/orders/sse",                        "own"],

  // Products
  ["get",    "/products",                          ["magasin:products", "magasin:entrepots", "boutique:whatsapp-campagne", "boutique:commerciaux", "crm:social"]],
  ["post",   "/products",                          "own"],
  ["get",    "/products/stats",                    PRODUCTS],
  ["get",    "/products/export",                   "own"],
  ["post",   "/products/generate-slugs",           "own"],
  ["get",    "/products/search",                   ["magasin:products", "store:orders"]],
  ["get",    "/products/:productId/variants",      "own"], // public: the shop reads it
  ["post",   "/products/:productId/variants",      PRODUCT_SCREENS],
  ["put",    "/products/:productId/variants/:id",  PRODUCT_SCREENS],
  ["delete", "/products/:productId/variants/:id",  PRODUCT_SCREENS],
  ["patch",  "/products/:productId/variants/:id/boutique-transfer", PRODUCT_SCREENS],
  ["get",    "/products/:id",                      PRODUCT_SCREENS],
  ["patch",  "/products/:id",                      PRODUCT_SCREENS],
  ["delete", "/products/:id",                      "own"],
  ["get",    "/accessoires/produits",              PRODUCT_SCREENS],
  ["get",    "/accessoires/:id",                   PRODUCT_SCREENS],
  ["put",    "/accessoires/:id",                   PRODUCT_SCREENS],
  ["get",    "/schema/columns",                    PRODUCT_SCREENS],
  ["post",   "/schema/migrate",                    "own"],
  ["post",   "/upload",                            PRODUCT_SCREENS],
  ["get",    "/categories",                        ["magasin:categories", "magasin:products", "magasin:entrepots"]],
  ["post",   "/categories",                        CATEGORIES],
  ["patch",  "/categories/:id",                    CATEGORIES],
  ["delete", "/categories/:id",                    CATEGORIES],
  ["get",    "/marques",                           ["magasin:categories", "magasin:products", "magasin:entrepots"]],
  ["post",   "/marques",                           CATEGORIES],
  ["patch",  "/marques/:id",                       CATEGORIES],
  ["delete", "/marques/:id",                       CATEGORIES],
  ["get",    "/entrepots",                         "own"],
  ["post",   "/entrepots",                         "own"],
  ["delete", "/entrepots/:id",                     "own"],

  // Suppliers and purchases
  ["get",    "/fournisseurs",                      ["magasin:fournisseurs", "magasin:achats"]],
  ["post",   "/fournisseurs",                      ["magasin:fournisseurs", "magasin:achats"]],
  ["patch",  "/fournisseurs/:id",                  ["magasin:fournisseurs"]],
  ["delete", "/fournisseurs/:id",                  ["magasin:fournisseurs"]],
  ["get",    "/achats",                            ACHATS],
  ["post",   "/achats",                            ACHATS],
  ["get",    "/achats/:id",                        ACHATS],
  ["get",    "/achats/:id/reception",              ACHATS],
  ["patch",  "/achats/:id",                        ACHATS],
  ["delete", "/achats/:id",                        ACHATS],

  // Warehouse stock
  ["get",    "/stock/produits",                    STOCK],
  ["get",    "/stock/entrepots",                   STOCK],
  ["get",    "/stock/mouvements",                  STOCK],
  ["get",    "/stock/ecarts",                      STOCK],
  ["post",   "/stock/entree",                      STOCK],
  ["post",   "/stock/sortie",                      STOCK],
  ["post",   "/stock/ajustement",                  STOCK],
  ["get",    "/stock/ecarts/export",               "own"],
  ["get",    "/stock/history",                     "own"],
  ["get",    "/stock/pending",                     "own"],
  ["post",   "/stock/pending/:id/approve",         "own"],

  // Physical shop
  ["get",    "/stock-boutique",                    ["boutique:stock-boutique", "boutique:create_vente", "boutique:proforma", "boutique:packs"]],
  ["get",    "/stock-boutique/entrees",            ["boutique:stock-boutique"]],
  ["post",   "/stock-boutique/mouvement",          "own"],
  ["get",    "/boutique-clients",                  ["boutique:boutique-clients", "boutique:boutique-segmentation", "boutique:create_vente", "boutique:whatsapp-campagne"]],
  ["get",    "/boutique-segmentation",             ["boutique:boutique-segmentation"]],
  ["get",    "/relances-clients",                  CLIENTS],
  ["post",   "/relances-clients",                  CLIENTS],
  ["post",   "/boutique-clients",                  CLIENTS],
  ["get",    "/boutique-clients/:id",              CLIENTS],
  ["patch",  "/boutique-clients/:id",              CLIENTS],
  ["delete", "/boutique-clients/:id",              CLIENTS],
  ["get",    "/ventes/factures",                   "own"],
  ["post",   "/ventes/factures",                   "own"],
  ["get",    "/ventes/factures/:id",               "own"],
  ["get",    "/ventes/factures/:id/annulation",    "own"],
  ["patch",  "/ventes/factures/:id",               "own"],
  ["delete", "/ventes/factures/:id",               "own"],
  ["get",    "/ventes/factures/:id/retour",        "own"],
  ["post",   "/ventes/factures/:id/retour",        "own"],
  ["get",    "/ventes/vendeurs",                   "own"],
  ["get",    "/ventes/complements",                ["boutique:create_vente"]],
  ["get",    "/packs",                             ["boutique:packs"]],
  ["post",   "/packs",                             ["boutique:packs"]],
  ["put",    "/packs/:id",                         ["boutique:packs"]],
  ["delete", "/packs/:id",                         ["boutique:packs"]],
  ["get",    "/ventes/favoris",                    ["boutique:create_vente"]],
  ["get",    "/ventes/coupon",                     ["boutique:create_vente"]],
  ["get",    "/ventes/attente",                    ["boutique:create_vente"]],
  ["post",   "/ventes/attente",                    ["boutique:create_vente"]],
  ["delete", "/ventes/attente/:id",                ["boutique:create_vente"]],
  // Asking is for sellers, answering for administrators
  ["get",    "/ventes/remises",                    "admins"],
  ["post",   "/ventes/remises",                    ["boutique:create_vente"]],
  ["get",    "/ventes/remises/:id",                ["boutique:create_vente"]],
  ["patch",  "/ventes/remises/:id",                "admins"],
  ["get",    "/ventes/objectifs",                  ["boutique:objectifs"]], // own line only
  ["put",    "/ventes/objectifs",                  "admins"],
  ["get",    "/ventes/objectifs/moi",              "signed_in"], // own goal, even without the right to the page
  ["get",    "/ventes/livraisons",                 "own"],
  ["get",    "/ventes/devis",                      "own"],
  ["get",    "/ventes/devis/:id",                  "own"],
  ["post",   "/ventes/devis",                      "own"],
  ["patch",  "/ventes/devis/:id",                  "own"],
  ["delete", "/ventes/devis/:id",                  "own"],
  ["post",   "/ventes/backfill-entrepot-finance",  "own"],
  ["get",    "/creances",                          "own"],
  ["get",    "/creances/client",                   "own"],
  ["get",    "/creances/:id/historique",           "own"],
  ["post",   "/creances/:id/paiement",             "own"],
  ["post",   "/creances/:id/echeance",             "own"],
  ["post",   "/creances/:id/relance",              "own"],
  ["get",    "/finance",                           "own"],
  ["post",   "/finance",                           "own"],
  ["delete", "/finance",                           "own"],
  ["get",    "/finance/caisse",                    "own"], // a team member only gets their own till
  ["post",   "/finance/remises",                   "own"],
  ["patch",  "/finance/remises/:id",               "own"],
  ["get",    "/finance/clotures",                  "own"],
  ["post",   "/finance/clotures",                  "own"],
  ["patch",  "/finance/:id",                       "own"],
  ["delete", "/finance/:id",                       "own"],
  ["get",    "/livraisons",                        LIVRAISONS],
  ["post",   "/livraisons",                        LIVRAISONS],
  ["patch",  "/livraisons/:id",                    LIVRAISONS],
  ["delete", "/livraisons/:id",                    LIVRAISONS],
  ["get",    "/livreurs",                          LIVRAISONS],
  ["post",   "/livreurs",                          LIVRAISONS],
  ["patch",  "/livreurs/:id",                      LIVRAISONS],
  ["delete", "/livreurs/:id",                      LIVRAISONS],
  // Approving a driver creates an account
  ["get",    "/livreur-inscriptions",              "admins"],
  ["post",   "/livreur-inscriptions/:id/approve",  "admins"],
  ["post",   "/livreur-inscriptions/:id/reject",   "admins"],
  ["get",    "/commerciaux",                       COMMERCIAUX],
  ["post",   "/commerciaux",                       COMMERCIAUX],
  ["get",    "/commerciaux/commissions",           COMMERCIAUX],
  ["post",   "/commissions/valider",               "admins"],
  ["post",   "/commissions/:id/payer",             "admins"],
  ["delete", "/commissions/:id",                   "admins"],
  ["get",    "/presence",                          ["boutique:presence"]],
  ["post",   "/presence/arrivee",                  ["boutique:presence"]],
  ["post",   "/presence/depart",                   ["boutique:presence"]],
  ["put",    "/presence/jour",                     "admins"],
  ["put",    "/presence/horaires",                 "admins"],
  ["patch",  "/commerciaux/:id",                   COMMERCIAUX],
  ["get",    "/commerciaux/:id/produits",          COMMERCIAUX],
  ["put",    "/commerciaux/:id/produits",          COMMERCIAUX],
  ["get",    "/tombola",                           TOMBOLA],
  ["post",   "/tombola",                           TOMBOLA],
  ["delete", "/tombola/:id",                       TOMBOLA],
  ["get",    "/tombola/:id/participants",          TOMBOLA],
  ["post",   "/tombola/:id/spin",                  TOMBOLA],
  ["post",   "/tombola/:id/notify",                TOMBOLA],

  // WhatsApp
  ["get",    "/whatsapp/webhook",                  "own"], // called by Meta
  ["post",   "/whatsapp/webhook",                  "own"], // called by Meta
  ["get",    "/whatsapp/threads",                  "own"],
  ["get",    "/whatsapp/threads/:phone",           "own"],
  ["delete", "/whatsapp/threads/:phone",           "own"],
  ["post",   "/whatsapp/threads/:phone/send",      "own"],
  ["post",   "/whatsapp/threads/:phone/send-audio", "own"],
  ["post",   "/whatsapp/threads/:phone/send-image", "own"],
  ["get",    "/whatsapp/media/:mediaId",           "own"],
  ["get",    "/whatsapp-campagne/preview",         "own"],
  ["post",   "/whatsapp-campagne/send",            "own"],
  ["get",    "/whatsapp-campagne/test-credentials", "own"],

  // Online store
  ["get",    "/orders",                            ORDERS],
  ["post",   "/orders",                            ORDERS],
  ["get",    "/orders/clients-search",             ORDERS],
  ["get",    "/orders/:id",                        ORDERS],
  // Without "orders", the route only lets a delivery be confirmed (sales screen)
  ["patch",  "/orders/:id",                        ["store:orders", "boutique:add_paiement"]],
  ["delete", "/orders/:id",                        "own"],
  ["get",    "/payment-plans",                     PLANS],
  ["get",    "/payment-plans/order/:orderId",      PLANS_IN_ORDERS],
  ["delete", "/payment-plans/:id",                 PLANS],
  ["patch",  "/payment-tranches/:id",              PLANS_IN_ORDERS],
  ["get",    "/coupons",                           ["store:coupons"]],
  ["post",   "/coupons",                           "own"],
  ["post",   "/reviews",                           ["store:reviews"]],
  ["get",    "/verifications",                     VERIFICATIONS],
  ["patch",  "/verifications/:id",                 VERIFICATIONS],
  ["get",    "/delivery-zones",                    ["store:settings/delivery"]],
  ["post",   "/delivery-zones",                    "own"],
  ["delete", "/delivery-zones/:id",                "own"],
  ["get",    "/referrals/settings",                "own"], // two percentages, read at checkout
  ["post",   "/referrals/settings",                "own"],
  ["post",   "/referrals",                         "own"],
  ["delete", "/referrals/:id",                     "own"],

  // CRM
  ["get",    "/clients",                           CRM],
  ["post",   "/clients",                           CRM],
  ["get",    "/clients/:id",                       CRM],
  ["put",    "/clients/:id",                       CRM],
  ["delete", "/clients/:id",                       "own"],
  ["get",    "/fidelite/client",                   ["boutique:create_vente"]],
  ["get",    "/fidelite/:id/historique",           ["crm:fidelite"]],
  ["post",   "/fidelite/:id/ajustement",           "admins"],
  ["get",    "/newsletter",                        ["crm:newsletter"]],
  ["delete", "/newsletter",                        ["crm:newsletter"]],
  ["post",   "/social/publish",                    ["crm:social"]],

  // Reports
  ["get",    "/analytics",                         ["admin:analytics"]],
  ["get",    "/rapports",                          ["admin:rapports", "boutique:boutique-stats"]],
  ["get",    "/tendances",                         ["admin:tendances", "boutique:boutique-stats"]],
  ["get",    "/performance-produits",              ["boutique:boutique-stats"]],

  // Administration
  ["get",    "/settings",                          "admins"],
  ["post",   "/settings",                          "admins"],
  ["get",    "/assistant/questions",               "admins"],
  ["post",   "/assistant/questions",               "admins"],
  ["get",    "/journal",                           "admins"],
  ["get",    "/journal/verification",              "admins"],
  ["get",    "/security-logs",                     "own"],
  ["post",   "/backup",                            "own"],
  ["get",    "/backups",                           "own"],
  ["get",    "/backups/:filename",                 "own"],
  ["get",    "/users",                             "own"],
  ["post",   "/users",                             "own"],
  ["patch",  "/users/:id",                         "own"],
  ["delete", "/users/:id",                         "own"],
  ["delete", "/users/:id/double-auth",             "own"],
  ["get",    "/users/:id/permissions",             "own"],
  ["put",    "/users/:id/permissions",             "own"],
  ["get",    "/team",                              "own"],
  ["post",   "/team",                              "own"],
  ["patch",  "/team/:id",                          "own"],
  ["delete", "/team/:id",                          "own"],
  ["delete", "/team/:id/double-auth",              "own"],
  ["get",    "/team/:id/permissions",              "own"],
  ["put",    "/team/:id/permissions",              "own"],
];

async function enforce(action: string, rule: RouteRule, req: Request, res: Response, leave: () => void) {
  // Every change that succeeds is noted in the history (see journal.ts)
  const enter = async () => {
    if (!/^(get|head|options) /.test(action)) await suivre(action, req, res);
    leave();
  };
  if (rule === "own") return enter();
  try {
    const session = await getSession(req);
    if (!session) return res.status(401).json({ error: "Non autorisé." });
    if (!isAllowed(session, rule)) return res.status(403).json({ error: "Accès refusé." });
    await enter();
  } catch (err) {
    console.error("[admin-policy]", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
}

const table = express.Router();
for (const [method, path, rule] of ADMIN_ROUTES) {
  // "router" leaves this table, so only the first matching line is applied
  table[method](path, (req: Request, res: Response, next: NextFunction) =>
    enforce(`${method} ${path}`, rule, req, res, () => next("router")));
}
// Unknown route: closed to the team
table.use((req: Request, res: Response, next: NextFunction) =>
  enforce(`${req.method.toLowerCase()} ${req.path}`, "admins", req, res, () => next("router")));

/** To mount before the admin routes. */
const adminPolicy = express.Router();
adminPolicy.use("/api/admin", table);

export default adminPolicy;
