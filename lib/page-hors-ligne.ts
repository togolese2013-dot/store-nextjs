import type { BoutiqueStockItem } from "./admin-db";
import type { Pack } from "./packs-regles";
import { retirerDuStock } from "./vente-brouillon";
import { lireVentes } from "./ventes-hors-ligne";

// What this device keeps to open the sale page without internet: the page with its files
// (served by public/sw-vente.js) and the last product list. Erased when signing in or out.
// The sales waiting to be sent are elsewhere (ventes-hors-ligne.ts) and are never erased here.

const PAGE_CACHE = "vente-hors-ligne-page", STOCK_CACHE = "vente-hors-ligne-stock"; // same name in sw-vente.js
const PAGE = "/admin/ventes/nouvelle", STOCK = "/stock", COMPLEMENTS = "/complements";

const canCache = () => typeof window !== "undefined" && "caches" in window;

/** Addresses of the scripts, styles and fonts named in a page or a style sheet. */
function fichiers(text: string): string[] {
  const found = text.match(/static\/(?:chunks|css|media)\/[^"'\\\s<>]+?\.(?:js|css|woff2?)/g) ?? [];
  return [...new Set(found.map(path => new URL(`/_next/${path}`, location.origin).pathname))];
}

/** Keeps today's version of the page. The previous one stays until the new one is complete. */
export async function preparerPage(): Promise<void> {
  // In development the files keep the same name when they change
  if (process.env.NODE_ENV !== "production" || !canCache() || !("serviceWorker" in navigator) || !navigator.onLine) return;
  await navigator.serviceWorker.register("/sw-vente.js", { scope: "/admin" });

  const page = await fetch(PAGE, { cache: "no-store" });
  if (!page.ok || page.redirected) return;
  const required = fichiers(await page.clone().text());
  // Loaded on demand, so not named in the page: the label reader
  await import("@/components/admin/ScanProduits");
  const loaded = performance.getEntriesByType("resource")
    .map(entry => new URL(entry.name))
    .filter(url => url.origin === location.origin && url.pathname.startsWith("/_next/static/"))
    .map(url => url.pathname);

  const cache = await caches.open(PAGE_CACHE);
  const wanted = new Set([PAGE]);
  const keep = async (path: string): Promise<void> => {
    if (wanted.has(path)) return;
    wanted.add(path);
    let file = await cache.match(path, { ignoreVary: true });
    if (!file) {
      const res = await fetch(path);
      if (!res.ok) throw new Error(`${path}: ${res.status}`);
      await cache.put(path, res.clone());
      file = res;
    }
    if (path.endsWith(".css")) {
      const base = new URL(path, location.origin);
      const urls = [...(await file.text()).matchAll(/url\(["']?([^"')]+)["']?\)/g)].map(m => new URL(m[1], base));
      await Promise.allSettled(urls.filter(u => u.origin === base.origin && u.pathname.startsWith("/_next/static/")).map(u => keep(u.pathname)));
    }
  };
  await Promise.all(required.map(keep));
  await Promise.allSettled(loaded.map(keep));
  await cache.put(PAGE, page);
  for (const request of await cache.keys()) {
    if (!wanted.has(new URL(request.url).pathname)) await cache.delete(request);
  }
}

export async function garderStock(items: BoutiqueStockItem[]): Promise<void> {
  if (!canCache()) return;
  const cache = await caches.open(STOCK_CACHE);
  await cache.put(STOCK, Response.json({ date: new Date().toISOString(), items }));
}

/** Last product list, without what was sold here since and is not sent yet. */
export async function lireStock(): Promise<{ date: string; items: BoutiqueStockItem[] } | null> {
  if (!canCache()) return null;
  try {
    const saved = await (await caches.open(STOCK_CACHE)).match(STOCK);
    if (!saved) return null;
    const { date, items } = await saved.json() as { date: string; items: BoutiqueStockItem[] };
    // Refused sales are to be corrected: their articles are chosen again
    const vendus = lireVentes().filter(vente => !vente.erreur).flatMap(vente => vente.brouillon.items);
    return { date, items: retirerDuStock(items, vendus).filter(p => p.externe || p.quantite > 0) };
  } catch {
    return null;
  }
}

interface ComplementsGardes { packs: Pack[]; accessoires: Record<number, number[]> }

export async function garderComplements(complements: ComplementsGardes): Promise<void> {
  if (!canCache()) return;
  await (await caches.open(STOCK_CACHE)).put(COMPLEMENTS, Response.json(complements));
}

export async function lireComplements(): Promise<ComplementsGardes | null> {
  if (!canCache()) return null;
  try {
    return await (await (await caches.open(STOCK_CACHE)).match(COMPLEMENTS))?.json() ?? null;
  } catch {
    return null;
  }
}

/** Devices are shared: the next account must not find the page of the previous one. */
export async function effacerPage(): Promise<void> {
  if (!canCache()) return;
  await Promise.allSettled([caches.delete(PAGE_CACHE), caches.delete(STOCK_CACHE)]);
}
