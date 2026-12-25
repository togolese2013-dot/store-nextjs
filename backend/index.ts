import { config } from "dotenv";
import { resolve } from "path";
config({ path: resolve(process.cwd(), "../.env.local") });
config({ path: resolve(process.cwd(), ".env") });
config({ path: resolve(__dirname, "../.env.local") });
config({ path: resolve(__dirname, "../.env") });

import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";

import { errorHandler, forwardAsyncErrors, logUnhandledRejections } from "./lib/async-errors";
import adminPolicy from "./lib/admin-policy";
import adminAuthRoutes      from "./routes/admin/auth";
import adminProductsRoutes  from "./routes/admin/products";
import adminVariantsRoutes  from "./routes/admin/variants";
import adminStockRoutes     from "./routes/admin/stock";
import adminStockBoutiqueRoutes from "./routes/admin/stock-boutique";
import adminVentesRoutes    from "./routes/admin/ventes";
import adminVentesOutilsRoutes from "./routes/admin/ventes-outils";
import adminCreancesRoutes  from "./routes/admin/creances";
import { ensureCaissesSchema } from "@/lib/caisses";
import { ensureVentesSchema } from "@/lib/ventes";
import { ensureFideliteSchema } from "@/lib/fidelite";
import { ensureRelancesSchema } from "@/lib/relances-clients";
import adminLivraisonsRoutes from "./routes/admin/livraisons";
import adminFinanceRoutes   from "./routes/admin/finance";
import adminClientsRoutes   from "./routes/admin/clients";
import adminOrdersRoutes    from "./routes/admin/orders";
import adminUploadRoutes    from "./routes/admin/upload";
import adminSettingsRoutes  from "./routes/admin/settings";
import adminFournisseursRoutes from "./routes/admin/fournisseurs";
import adminCategoriesRoutes   from "./routes/admin/categories";
import adminBoutiqueClientsRoutes from "./routes/admin/boutique-clients";
import adminNewsletterRoutes from "./routes/admin/newsletter";
import adminSchemaRoutes    from "./routes/admin/schema";
import adminEventsRoutes    from "./routes/admin/events";
import adminUsersRoutes     from "./routes/admin/users";
import adminReviewsRoutes       from "./routes/admin/reviews";
import adminPaymentPlansRoutes  from "./routes/admin/payment-plans";
import adminVerificationsRoutes from "./routes/admin/verifications";
import adminCommerciauxRoutes  from "./routes/admin/commerciaux";
import { ensureCommerciauxTables } from "./routes/admin/commerciaux";
import livreurRoutes        from "./routes/livreur";
import publicRoutes         from "./routes/public";
import accountRoutes        from "./routes/account";
import ordersRoutes         from "./routes/orders";
import mobileMoneyRoutes    from "./routes/mobile-money";
import { ensureAdminUsersCols, ensureUtilisateursCols, ensureOrderLivreurCols, ensureLivraisonCols, ensureTokenVersionCols, ensureIndexes, fixPendingMmOrders, ensureStockApprovalColumns } from "@/lib/admin-db";
import adminSecurityLogsRoutes from "./routes/admin/security-logs";
import { ensureSecurityLogsTable } from "./lib/security-log";
import adminAssistantRoutes from "./routes/admin/assistant";
import adminCommissionsRoutes from "./routes/admin/commissions";
import adminPresenceRoutes from "./routes/admin/presence";
import { ensureCommissionsSchema } from "@/lib/commissions";
import { ensurePresenceSchema } from "@/lib/presence";
import adminPacksRoutes from "./routes/admin/packs";
import { ensurePacksSchema } from "@/lib/packs";
import adminJournalRoutes from "./routes/admin/journal";
import adminAccessoiresRoutes from "./routes/admin/accessoires";
import { ensureAccessoiresSchema } from "@/lib/accessoires";
import { ensureCommandesSchema } from "@/lib/commandes";
import { ensureJournalSchema } from "@/lib/journal";
import { ensureReceptionsSchema } from "@/lib/receptions";
import adminRapportsRoutes  from "./routes/admin/rapports";
import adminTendancesRoutes        from "./routes/admin/tendances";
import adminPerfProduitsRoutes     from "./routes/admin/performance-produits";
import adminWhatsappInboxRoutes, { ensureWaMessagesCols } from "./routes/admin/whatsapp-inbox";
import { garderCorps } from "./lib/meta-signature";
import waWebhookRoutes, { ensureWaMessagesTable } from "./routes/whatsapp-webhook";
import analyticsRoutes       from "./routes/analytics";
import referralsRoutes       from "./routes/referrals";
import adminDeliveryZonesRoutes from "./routes/admin/delivery-zones";
import adminCouponsRoutes       from "./routes/admin/coupons";
import adminClientsSuiviRoutes  from "./routes/admin/clients-suivi";
import adminSocialRoutes        from "./routes/admin/social";
import adminWaCampagneRoutes     from "./routes/admin/whatsapp-campagne";
import adminLivreurInscriptionsRoutes from "./routes/admin/livreur-inscriptions";
import adminEntrepotsRoutes, { ensureEntrepotsTable } from "./routes/admin/entrepots";
import adminTombolaRoutes from "./routes/admin/tombola";
import adminBackupRoutes, { startSauvegardes } from "./routes/admin/backup";
import adminCompteRoutes from "./routes/admin/compte";
import { ensureDoubleAuthSchema } from "@/lib/double-auth";
import adminNotificationsRoutes from "./routes/admin/notifications";
import { startNotifications } from "./lib/notifications";
import { startReviewNotifier } from "./lib/review-notifier";
import { startDailySummary } from "./lib/daily-summary";

logUnhandledRejections();
forwardAsyncErrors();

const app  = express();
const PORT = Number(process.env.PORT) || 4000;

function splitEnvList(value: string | undefined): string[] {
  return value?.split(",").map(v => v.trim()).filter(Boolean) ?? [];
}

function originFromUrl(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

const allowedOrigins = new Set(
  [
    ...splitEnvList(process.env.FRONTEND_URL),
    ...splitEnvList(process.env.NEXT_PUBLIC_SITE_URL),
    ...splitEnvList(process.env.CORS_ORIGINS),
    "https://togolese.tg",
    "https://www.togolese.tg",
    "https://store.togolese.fr",
    "http://localhost:3000",
    "http://localhost:3003",
  ]
    .map(originFromUrl)
    .filter(Boolean) as string[]
);

function isAllowedOrigin(origin: string): boolean {
  const parsed = originFromUrl(origin);
  if (!parsed) return false;
  if (allowedOrigins.has(parsed)) return true;
  return /^https:\/\/([a-z0-9-]+\.)?togolese\.(tg|fr)$/i.test(parsed);
}

// ── Security middlewares ─────────────────────────────────────────────────────
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc:  ["'none'"],
      styleSrc:   ["'none'"],
      imgSrc:     ["'self'", "data:"],
      connectSrc: ["'self'"],
      frameAncestors: ["'none'"],
      formAction: ["'self'"],
    },
  },
}));

app.use(cors({
  origin: (origin, cb) => {
    if (!origin) return cb(null, true);
    // Allow any local network IP (192.168.x.x, 10.x.x.x) on any port — for mobile dev
    if (/^http:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(origin)) return cb(null, true);
    if (isAllowedOrigin(origin)) return cb(null, true);
    cb(Object.assign(new Error(`CORS: origine non autorisée — ${origin}`), { status: 403 }));
  },
  credentials: true,
}));

// Trust Railway's reverse proxy so X-Forwarded-For is read correctly by rate-limit
app.set("trust proxy", 1);

// Rate limiter — login endpoint: 10 attempts per 15 min per IP
const loginLimiter = rateLimit({
  windowMs:         15 * 60 * 1000,
  max:              10,
  standardHeaders:  true,
  legacyHeaders:    false,
  message:          { error: "Trop de tentatives. Réessayez dans 15 minutes." },
  keyGenerator:     (req) => ipKeyGenerator(req.ip ?? "unknown"),
  skip:             (req) => req.path === "/code", // needs the password first, and has its own lock
});
app.use("/api/admin/auth/login", loginLimiter);

// General API rate limiter — 200 requests per minute per IP
const generalLimiter = rateLimit({
  windowMs:         60 * 1000,
  max:              200,
  standardHeaders:  true,
  legacyHeaders:    false,
  message:          { error: "Trop de requêtes. Ralentissez." },
  skip:             (req) => req.path.startsWith("/api/admin/upload"), // uploads exempt
});
app.use(generalLimiter);

// Reviews — stricter limit to prevent spam (5 per 10 min per IP)
const reviewsLimiter = rateLimit({
  windowMs:        10 * 60 * 1000,
  max:             5,
  standardHeaders: true,
  legacyHeaders:   false,
  message:         { error: "Trop d'avis soumis. Réessayez dans 10 minutes." },
});
app.use("/api/reviews", reviewsLimiter);

app.use(express.json({ limit: "15mb", verify: garderCorps }));        // 15mb — allows base64 payment screenshots (~10mb image = ~14mb b64)
app.use(express.urlencoded({ extended: true, limit: "15mb" }));
app.use(cookieParser());

// ── Routes ──────────────────────────────────────────────────────────────────
app.use(adminPolicy); // who may call which /api/admin route
app.use(adminAuthRoutes);
app.use(adminProductsRoutes);
app.use(adminVariantsRoutes);
app.use(adminStockRoutes);
app.use(adminStockBoutiqueRoutes);
app.use(adminVentesRoutes);
app.use(adminVentesOutilsRoutes);
app.use(adminCreancesRoutes);
app.use(adminLivraisonsRoutes);
app.use(adminFinanceRoutes);
app.use(adminClientsRoutes);
app.use(adminOrdersRoutes);
app.use(adminUploadRoutes);
app.use(adminSettingsRoutes);
app.use(adminFournisseursRoutes);
app.use(adminCategoriesRoutes);
app.use(adminBoutiqueClientsRoutes);
app.use(adminNewsletterRoutes);
app.use(adminSchemaRoutes);
app.use(adminEventsRoutes);
app.use(adminUsersRoutes);
app.use(adminReviewsRoutes);
app.use(adminPaymentPlansRoutes);
app.use(adminVerificationsRoutes);
app.use(adminCommerciauxRoutes);
app.use(adminSecurityLogsRoutes);
app.use(adminJournalRoutes);
app.use(adminPacksRoutes);
app.use(adminCommissionsRoutes);
app.use(adminPresenceRoutes);
app.use(adminAssistantRoutes);
app.use(adminAccessoiresRoutes);
app.use(adminRapportsRoutes);
app.use(adminTendancesRoutes);
app.use(adminPerfProduitsRoutes);
app.use(livreurRoutes);
app.use(publicRoutes);
app.use(accountRoutes);
app.use(ordersRoutes);
app.use(mobileMoneyRoutes);
app.use(adminWhatsappInboxRoutes);
app.use(waWebhookRoutes);
app.use(analyticsRoutes);
app.use(referralsRoutes);
app.use(adminDeliveryZonesRoutes);
app.use(adminCouponsRoutes);
app.use(adminClientsSuiviRoutes);
app.use(adminSocialRoutes);
app.use(adminWaCampagneRoutes);
app.use(adminLivreurInscriptionsRoutes);
app.use(adminEntrepotsRoutes);
app.use(adminTombolaRoutes);
app.use(adminBackupRoutes);
app.use(adminNotificationsRoutes);
app.use(adminCompteRoutes);

app.get("/", (_req, res) => {
  res.json({ status: "ok", service: "togolese-shop-backend" });
});

app.use(errorHandler); // after every route

app.listen(PORT, async () => {
  console.log(`[backend] Serveur démarré sur le port ${PORT}`);
  try {
    await ensureAdminUsersCols();
    console.log("[backend] admin_users schema OK");
  } catch (e) {
    console.error("[backend] ensureAdminUsersCols failed:", e);
  }

  try {
    await ensureStockApprovalColumns();
    console.log("[backend] stock approval schema OK");
  } catch (e) {
    console.error("[backend] ensureStockApprovalColumns failed:", e);
  }
  try {
    await ensureUtilisateursCols();
    console.log("[backend] utilisateurs schema OK");
  } catch (e) {
    console.error("[backend] ensureUtilisateursCols failed:", e);
  }
  try {
    await ensureOrderLivreurCols();
    console.log("[backend] orders livreur cols OK");
  } catch (e) {
    console.error("[backend] ensureOrderLivreurCols failed:", e);
  }
try {
    await ensureCommerciauxTables();
    console.log("[backend] commerciaux tables OK");
  } catch (e) {
    console.error("[backend] ensureCommerciauxTables failed:", e);
  }
try {
    await ensureLivraisonCols();
    console.log("[backend] livraisons_ventes FK migration OK");
  } catch (e) {
    console.error("[backend] ensureLivraisonCols failed:", e);
  }
  try {
    await ensureTokenVersionCols();
    console.log("[backend] token_version cols OK");
  } catch (e) {
    console.error("[backend] ensureTokenVersionCols failed:", e);
  }
  try {
    await ensureSecurityLogsTable();
    console.log("[backend] security_logs table OK");
  } catch (e) {
    console.error("[backend] ensureSecurityLogsTable failed:", e);
  }
  try {
    await ensureIndexes();
    console.log("[backend] indexes OK");
  } catch (e) {
    console.error("[backend] ensureIndexes failed:", e);
  }
  try {
    await ensureWaMessagesTable();
    console.log("[backend] wa_messages table OK");
  } catch (e) {
    console.error("[backend] ensureWaMessagesTable failed:", e);
  }
  try {
    await ensureWaMessagesCols();
    console.log("[backend] wa_messages media cols OK");
  } catch (e) {
    console.error("[backend] ensureWaMessagesCols failed:", e);
  }
  try {
    await ensureEntrepotsTable();
    console.log("[backend] entrepots table OK");
  } catch (e) {
    console.error("[backend] ensureEntrepotsTable failed:", e);
  }
  try {
    await ensureVentesSchema(); // includes the creances schema
    console.log("[backend] ventes schema OK");
  } catch (e) {
    console.error("[backend] ensureVentesSchema failed:", e);
  }
  try {
    await ensureCommandesSchema();
    await ensureReceptionsSchema();
    console.log("[backend] commandes schema OK");
  } catch (e) {
    console.error("[backend] ensureCommandesSchema failed:", e);
  }
  try {
    await ensureCaissesSchema(); // includes the closings schema
    console.log("[backend] caisses schema OK");
  } catch (e) {
    console.error("[backend] ensureCaissesSchema failed:", e);
  }
  try {
    await Promise.all([ensureFideliteSchema(), ensureRelancesSchema()]); // the first start opens the points programme
    console.log("[backend] clients schema OK");
  } catch (e) {
    console.error("[backend] clients schema failed:", e);
  }
  try {
    await Promise.all([ensureJournalSchema(), ensureAccessoiresSchema(), ensureCommissionsSchema(), ensurePresenceSchema(), ensurePacksSchema(), ensureDoubleAuthSchema()]);
    console.log("[backend] journal, accessories, commissions, attendance and packs schema OK");
  } catch (e) {
    console.error("[backend] journal, accessories, commissions, attendance or packs schema failed:", e);
  }
  startNotifications().catch(e => console.error("[notifications] startup error:", e));
  startSauvegardes().catch(e => console.error("[backup] startup error:", e));
  startReviewNotifier();
  startDailySummary().catch(e => console.error("[daily-summary] startup error:", e));
  // Fix old MM orders where payment was confirmed but order status stayed pending
  fixPendingMmOrders();

});

export default app;
