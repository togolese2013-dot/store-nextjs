import { apiGet } from "@/lib/api";
import { getMagasinResume } from "@/lib/admin-db";
import { adminCan } from "@/lib/admin-session";
import type { Category, Product } from "@/lib/utils";
import type { StockMovement } from "@/components/admin/MouvementsTable";
import ProductsManager, { type ProductsView } from "@/components/admin/ProductsManager";

export const metadata = { title: "Tous les produits" };

const LIMIT = 20;

interface PageProps {
  searchParams: Promise<{ q?: string; category?: string; brand?: string; filter?: string; page?: string; view?: string; statut?: string }>;
}

export default async function AdminProductsPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  // `filter` is the older way to name a category or a brand: "cat:3", "brand:5"
  const [kind, id] = (sp.filter ?? "").split(":");
  const view: ProductsView = {
    view:     sp.view === "mouvements" ? "mouvements" : "stock",
    q:        sp.q?.trim() ?? "",
    category: Number(kind === "cat"   ? id : sp.category) || undefined,
    brand:    Number(kind === "brand" ? id : sp.brand)    || undefined,
    statut:   sp.statut === "disponible" || sp.statut === "faible" || sp.statut === "epuise" ? sp.statut : "all",
    page:     Math.max(1, Math.floor(Number(sp.page)) || 1),
  };
  const isStock = view.view === "stock";

  const params = new URLSearchParams({ limit: String(LIMIT), offset: String((view.page - 1) * LIMIT) });
  if (view.q) params.set("q", view.q);
  if (isStock) {
    if (view.category)         params.set("category", String(view.category));
    if (view.brand)            params.set("brand", String(view.brand));
    if (view.statut !== "all") params.set("statut", view.statut);
  } else params.set("type", "tous");

  const [categories, marques, stats, movementCounts, resume, list, canDelete, canSlugs, canExport] = await Promise.all([
    apiGet<{ data: Category[] }>("/api/admin/categories").catch(() => ({ data: [] })),
    apiGet<{ data: { id: number; nom: string }[] }>("/api/admin/marques").catch(() => ({ data: [] })),
    apiGet<{ stockStats: { en_stock: number; valeur_totale: number } }>("/api/admin/products/stats").catch(() => null),
    apiGet<{ counts: { total: number } }>("/api/admin/stock/mouvements?type=tous&limit=1&offset=0").catch(() => null),
    getMagasinResume().catch(err => { console.error("[products] figures", err); return null; }),
    apiGet<{ products?: Product[]; items?: StockMovement[]; total: number }>(`/api/admin/${isStock ? "products" : "stock/mouvements"}?${params}`)
      .catch(err => { console.error("[products] list", err); return null; }),
    adminCan("magasin", "delete_product"),
    adminCan("magasin", "generate_slugs"),
    adminCan("magasin", "export_csv"),
  ]);

  return (
    <ProductsManager
      view={view} products={list?.products ?? []} movements={list?.items ?? []} total={list?.total ?? 0} limit={LIMIT} failed={list === null}
      counts={{ products: stats?.stockStats.en_stock ?? 0, movements: movementCounts?.counts.total ?? 0 }}
      valeur={stats?.stockStats.valeur_totale ?? 0} resume={stats && resume}
      categories={categories.data ?? []} marques={marques.data ?? []}
      can={{ delete: canDelete, slugs: canSlugs, export: canExport }}
    />
  );
}
