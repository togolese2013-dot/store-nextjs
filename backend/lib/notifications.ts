import { createHash, randomUUID } from "crypto";
import type mysql from "mysql2/promise";
import webpush from "web-push";
import { isAllowed, type AccessRule } from "@/lib/admin-access";
import type { AdminPermissions } from "@/lib/admin-permissions";
import { CreanceError } from "@/lib/creances";
import { db, formatPrice } from "@/lib/db";
import { libelleAction, type Domaine } from "@/lib/journal-regles";
import { activiteDe, isTypeNotification, NOTIFICATIONS, type Annonce, type TypeNotification } from "@/lib/notifications-regles";
import type { Compte } from "@/lib/ventes";
import { adminEmitter } from "./admin-events";

// Notifications received even when the admin is closed. The text is encrypted for the device:
// Google, Apple and Mozilla only carry it.

const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, NEXT_PUBLIC_SITE_URL } = process.env;
export const clePublique = VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY ? VAPID_PUBLIC_KEY : null;
if (clePublique) webpush.setVapidDetails(NEXT_PUBLIC_SITE_URL?.startsWith("https://") ? NEXT_PUBLIC_SITE_URL : "https://togolese.tg", clePublique, VAPID_PRIVATE_KEY!);

/** The address comes from the browser and this server calls it: only the real push services. */
const SERVICES = /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/;
const APPAREILS_MAX = 10;

export interface Personne { compte: Compte; id: number }
export interface Notification { titre: string; texte: string; url: string; /** Replaces the previous one with the same tag */ tag: string }

let schemaReady: Promise<void> | null = null;
export function ensureNotificationsSchema(): Promise<void> {
  schemaReady ??= (async () => {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS push_appareils (
        id         INT AUTO_INCREMENT PRIMARY KEY,
        compte     VARCHAR(10)  NOT NULL,
        auteur_id  INT          NOT NULL,
        empreinte  CHAR(64)     NOT NULL UNIQUE,
        adresse    TEXT         NOT NULL,
        p256dh     VARCHAR(120) NOT NULL,
        auth       VARCHAR(60)  NOT NULL,
        created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_push_personne (compte, auteur_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS push_coupees (
        compte    VARCHAR(10) NOT NULL,
        auteur_id INT         NOT NULL,
        type      VARCHAR(20) NOT NULL,
        PRIMARY KEY (compte, auteur_id, type)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS stock_alertes (
        produit_id INT         NOT NULL,
        variant_id INT         NOT NULL DEFAULT 0,
        niveau     VARCHAR(10) NOT NULL,
        PRIMARY KEY (produit_id, variant_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  })().catch(err => { schemaReady = null; throw err; });
  return schemaReady;
}

const empreinteDe = (adresse: string) => createHash("sha256").update(adresse).digest("hex");

// ─── Devices ──────────────────────────────────────────────────────────────────

/**
 * `demande`: the person turned it on, now or before signing out of this device. Otherwise the
 * page only reports the device it runs on: one left by somebody else stops receiving, and an
 * unknown one is not added. Returns whether the device is on for this person.
 */
export async function noterAppareil(personne: Personne, abonnement: unknown, demande: boolean): Promise<boolean> {
  await ensureNotificationsSchema();
  const { endpoint, keys } = (abonnement ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const p256dh = keys?.p256dh, auth = keys?.auth;
  let host = "";
  try { const url = new URL(String(endpoint)); if (url.protocol === "https:" && !url.port) host = url.hostname; } catch { /* refused below */ }
  if (typeof endpoint !== "string" || endpoint.length > 2000 || !SERVICES.test(host)
    || typeof p256dh !== "string" || !/^[\w-]{80,100}=*$/.test(p256dh) || typeof auth !== "string" || !/^[\w-]{20,30}=*$/.test(auth)) {
    throw new CreanceError("Ce navigateur n'est pas pris en charge.");
  }
  const empreinte = empreinteDe(endpoint);
  if (!demande) {
    const [[row]] = await db.execute<mysql.RowDataPacket[]>("SELECT compte, auteur_id FROM push_appareils WHERE empreinte = ?", [empreinte]);
    if (!row) return false;
    if (row.compte !== personne.compte || Number(row.auteur_id) !== personne.id) {
      await db.execute("DELETE FROM push_appareils WHERE empreinte = ?", [empreinte]);
      return false;
    }
  }
  await db.execute(
    `INSERT INTO push_appareils (compte, auteur_id, empreinte, adresse, p256dh, auth) VALUES (?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE compte = VALUES(compte), auteur_id = VALUES(auteur_id), p256dh = VALUES(p256dh), auth = VALUES(auth)`,
    [personne.compte, personne.id, empreinte, endpoint, p256dh, auth]);
  const [vieux] = await db.query<mysql.RowDataPacket[]>(
    "SELECT id FROM push_appareils WHERE compte = ? AND auteur_id = ? ORDER BY id DESC LIMIT 100 OFFSET ?", [personne.compte, personne.id, APPAREILS_MAX]);
  if (vieux.length) await db.query("DELETE FROM push_appareils WHERE id IN (?)", [vieux.map(v => v.id)]);
  return true;
}

export async function retirerAppareil(personne: Personne, endpoint: unknown): Promise<void> {
  if (typeof endpoint !== "string") throw new CreanceError("Appareil invalide.");
  await db.execute("DELETE FROM push_appareils WHERE empreinte = ? AND compte = ? AND auteur_id = ?", [empreinteDe(endpoint), personne.compte, personne.id]);
}

/** After a change of password: a device added by somebody else must not go on receiving. */
export async function retirerAppareils(personne: Personne): Promise<void> {
  await ensureNotificationsSchema();
  await db.execute("DELETE FROM push_appareils WHERE compte = ? AND auteur_id = ?", [personne.compte, personne.id]);
}

export async function lireCoupees(personne: Personne): Promise<TypeNotification[]> {
  await ensureNotificationsSchema();
  const [rows] = await db.execute<mysql.RowDataPacket[]>("SELECT type FROM push_coupees WHERE compte = ? AND auteur_id = ?", [personne.compte, personne.id]);
  return rows.map(r => r.type).filter(isTypeNotification);
}

export async function choisir(personne: Personne, type: TypeNotification, recevoir: boolean): Promise<void> {
  await ensureNotificationsSchema();
  await db.execute(recevoir ? "DELETE FROM push_coupees WHERE compte = ? AND auteur_id = ? AND type = ?" : "INSERT IGNORE INTO push_coupees (compte, auteur_id, type) VALUES (?,?,?)",
    [personne.compte, personne.id, type]);
}

// ─── Sending ──────────────────────────────────────────────────────────────────

async function envoyer(appareils: mysql.RowDataPacket[], notification: Notification): Promise<number> {
  const results = await Promise.all(appareils.map(async a => {
    try {
      await webpush.sendNotification({ endpoint: a.adresse, keys: { p256dh: a.p256dh, auth: a.auth } }, JSON.stringify(notification), { TTL: 24 * 3600, urgency: "high", timeout: 10_000 });
      return true;
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      // The browser gave the subscription up
      if (status === 404 || status === 410) await db.execute("DELETE FROM push_appareils WHERE id = ?", [a.id]);
      else console.error("[notifications]", status ?? (err as Error).message);
      return false;
    }
  }));
  return results.filter(Boolean).length;
}

/**
 * Rights are read now, not when the device was added. `seulement` keeps the persons concerned.
 * Never throws: the action itself is done.
 */
export async function notifier(type: TypeNotification, notification: Notification, sauf?: Personne, seulement?: (personne: Personne) => boolean): Promise<void> {
  if (!clePublique) return;
  try {
    await ensureNotificationsSchema();
    const [rows] = await db.query<mysql.RowDataPacket[]>(
      `SELECT a.*, p.role, p.permissions FROM push_appareils a
       JOIN (SELECT CAST('admin' AS CHAR) AS compte, id, role, CAST(permissions AS CHAR) AS permissions FROM admin_users WHERE actif = 1
             UNION ALL SELECT 'staff', id, 'staff', CAST(permissions AS CHAR) FROM utilisateurs WHERE actif = 1) p
         ON p.id = a.auteur_id AND p.compte = CONVERT(a.compte USING utf8mb4) COLLATE utf8mb4_unicode_ci
       WHERE NOT EXISTS (SELECT 1 FROM push_coupees c WHERE c.compte = a.compte AND c.auteur_id = a.auteur_id AND c.type = ?)`, [type]);
    const rule: AccessRule = NOTIFICATIONS[type].rule;
    const permis = rows.filter(r => {
      if (sauf && sauf.compte === r.compte && sauf.id === Number(r.auteur_id)) return false;
      if (seulement && !seulement({ compte: r.compte, id: Number(r.auteur_id) })) return false;
      let permissions: AdminPermissions | null = null;
      try { permissions = r.permissions ? JSON.parse(r.permissions) : null; } catch { /* no rights */ }
      return isAllowed({ role: r.role, permissions }, rule);
    });
    await envoyer(permis, notification);
  } catch (err) {
    console.error("[notifications]", type, err);
  }
}

/** Tells the administrators what somebody else has just done. Never throws. */
export async function notifierActivite(fait: { auteur: Personne & { nom: string }; action: string; domaine: Domaine; cible: string | null; details: string[]; /** What was acted on */ id?: unknown; annonce?: Annonce }): Promise<void> {
  const activite = activiteDe(fait.action, fait.domaine, fait.id);
  if (!activite) return;
  await notifier(activite.type, {
    titre: `${fait.auteur.nom.trim()} : ${fait.annonce?.titre ?? libelleAction(fait.action)}`,
    texte: (fait.annonce?.texte ?? [fait.cible, ...fait.details].filter(Boolean).join(", ")).slice(0, fait.annonce ? 400 : 200),
    url:   activite.url,
    tag:   `activite-${randomUUID()}`, // each one is kept
  }, fait.auteur);
}

export async function essayer(personne: Personne): Promise<number> {
  await ensureNotificationsSchema();
  const [rows] = await db.execute<mysql.RowDataPacket[]>("SELECT * FROM push_appareils WHERE compte = ? AND auteur_id = ?", [personne.compte, personne.id]);
  return envoyer(rows, { titre: "Essai réussi", texte: "Cet appareil reçoit les notifications de Togolese Shop.", url: "/admin/compte", tag: "essai" });
}

// ─── Low stock ────────────────────────────────────────────────────────────────

/** Tells each product once when it goes under its alert level, and once more when none is left. */
export async function verifierStock(): Promise<void> {
  await ensureNotificationsSchema();
  const [[bas], [connus]] = await Promise.all([
    db.query<mysql.RowDataPacket[]>(
      `SELECT p.id AS produit_id, 0 AS variant_id, CONVERT(p.nom USING utf8mb4) COLLATE utf8mb4_unicode_ci AS nom, bs.quantite, GREATEST(0, COALESCE(p.stock_magasin, 0)) AS magasin
       FROM produits p JOIN boutique_stock bs ON bs.produit_id = p.id
       WHERE p.actif = 1 AND p.entrepot_id IS NULL AND bs.quantite <= COALESCE(bs.seuil_alerte, 5)
         AND NOT EXISTS (SELECT 1 FROM product_variants v WHERE v.produit_id = p.id)
       UNION ALL
       SELECT p.id, v.id, CONCAT(CONVERT(p.nom USING utf8mb4) COLLATE utf8mb4_unicode_ci, ' — ', CONVERT(v.nom USING utf8mb4) COLLATE utf8mb4_unicode_ci), v.stock_boutique, GREATEST(0, COALESCE(v.stock, 0))
       FROM product_variants v JOIN produits p ON p.id = v.produit_id
       WHERE p.actif = 1 AND p.entrepot_id IS NULL AND v.stock_boutique <= 5`),
    db.query<mysql.RowDataPacket[]>("SELECT produit_id, variant_id, niveau FROM stock_alertes"),
  ]);
  const cle     = (r: mysql.RowDataPacket) => `${r.produit_id}_${r.variant_id}`;
  const niveau  = (r: mysql.RowDataPacket) => Number(r.quantite) <= 0 ? "epuise" : "bas";
  const ancien  = new Map(connus.map(r => [cle(r), r.niveau as string]));
  const actuels = new Set(bas.map(cle));
  const change  = bas.filter(r => ancien.get(cle(r)) !== niveau(r));
  const remontes = connus.filter(r => !actuels.has(cle(r)));

  if (change.length) {
    await db.query("INSERT INTO stock_alertes (produit_id, variant_id, niveau) VALUES ? ON DUPLICATE KEY UPDATE niveau = VALUES(niveau)", [change.map(r => [r.produit_id, r.variant_id, niveau(r)])]);
  }
  for (const r of remontes) await db.execute("DELETE FROM stock_alertes WHERE produit_id = ? AND variant_id = ?", [r.produit_id, r.variant_id]);

  // First run: what is already low is not news
  if (ancien.size === 0) return;
  // From "none left" back to "low" is a refill, not an alert
  const nouveaux = change.filter(r => !(ancien.get(cle(r)) === "epuise" && niveau(r) === "bas"));
  if (!nouveaux.length) return;
  const detail = (r: mysql.RowDataPacket) => `${Number(r.quantite) <= 0 ? "épuisé" : `reste ${r.quantite}`} en boutique, ${r.magasin} au magasin`;
  const [seul] = nouveaux;
  await notifier("stock", nouveaux.length === 1
    ? { titre: "Stock bas", texte: `${seul.nom.trim()} : ${detail(seul)}`, url: "/admin/stock-boutique", tag: `stock-${cle(seul)}` }
    : { titre: `Stock bas : ${nouveaux.length} produits`, texte: nouveaux.slice(0, 4).map(r => r.nom.trim()).join(", ") + (nouveaux.length > 4 ? "…" : ""), url: "/admin/stock-boutique", tag: "stock" });
}

// ─── What happens in the shop ─────────────────────────────────────────────────

export async function startNotifications(): Promise<void> {
  await ensureNotificationsSchema();
  if (!clePublique) console.warn("[notifications] VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are missing: no notification will be sent");
  let timer: NodeJS.Timeout | null = null;
  const stockPlusTard = () => {
    timer ??= setTimeout(() => { timer = null; verifierStock().catch(err => console.error("[notifications] stock", err)); }, 5000);
  };
  stockPlusTard();
  adminEmitter.on("admin", (e: Record<string, unknown>) => {
    const sauf = e.auteur as Personne | undefined;
    if (e.type === "commande" && e.reference) {
      notifier("commande", { titre: "Nouvelle commande", texte: `${e.reference}, ${e.nom || "client"}, ${formatPrice(Number(e.total ?? 0))}`, url: e.id ? `/admin/orders/${e.id}` : "/admin/orders", tag: `order-${e.reference}` }, sauf);
    } else if (e.type === "message" && e.from && e.type_action !== "sent") {
      notifier("message", { titre: String(e.nom || e.from), texte: String(e.body ?? "").slice(0, 200), url: `/admin/whatsapp/${encodeURIComponent(String(e.from))}`, tag: `wa-${e.from}` });
    } else if (e.type === "remise" && e.demande) {
      notifier("remise", { titre: "Remise à valider", texte: String(e.demande), url: "/admin/ventes", tag: "remise" }, sauf);
    }
    if (["stock", "vente", "commande", "produit", "achat"].includes(String(e.type))) stockPlusTard();
  });
}
