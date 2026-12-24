"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, Download, Link2, Loader2, Package, Plus } from "lucide-react";
import type { MagasinResume } from "@/lib/admin-db";
import { sendJson } from "@/lib/send-json";
import type { Category, Product } from "@/lib/utils";
import AddProductModal from "@/components/admin/AddProductModal";
import EditProductModal from "@/components/admin/EditProductModal";
import { Confirmation, Erreur, Flash } from "@/components/admin/Fenetre";
import { Select } from "@/components/admin/FilterBar";
import MouvementModal from "@/components/admin/MouvementModal";
import MouvementsTable, { type StockMovement } from "@/components/admin/MouvementsTable";
import PageHeader from "@/components/admin/PageHeader";
import Pagination from "@/components/admin/Pagination";
import ProductQRModal from "@/components/admin/ProductQRModal";
import ProductQuickViewModal from "@/components/admin/ProductQuickViewModal";
import ProductsStats from "@/components/admin/ProductsStats";
import ProductsTable, { type ProductWindow } from "@/components/admin/ProductsTable";
import TabBar from "@/components/admin/TabBar";
import { EMPTY } from "@/components/admin/ui";

export interface ProductsView { view: "stock" | "mouvements"; q: string; category?: number; brand?: number; statut: "all" | "disponible" | "faible" | "epuise"; page: number }

interface Props {
  view:       ProductsView;
  products:   Product[];
  movements:  StockMovement[];
  total:      number;
  limit:      number;
  counts:     { products: number; movements: number };
  valeur:     number;
  /** null when the figures could not be read */
  resume:     MagasinResume | null;
  failed:     boolean;
  categories: Category[];
  marques:    { id: number; nom: string }[];
  can:        { delete: boolean; slugs: boolean; export: boolean };
}

const HEADER_BUTTON = "h-10 px-3 rounded-[10px] sm:px-4 inline-flex items-center gap-2 bg-slate-200/70 text-slate-700 text-sm font-semibold hover:bg-slate-200 disabled:opacity-50 transition-colors";

/** Filters of the list, as the API and the address of the page name them. */
function toParams({ q, category, brand, statut }: ProductsView) {
  const params = new URLSearchParams();
  if (q)                params.set("q", q);
  if (category)         params.set("category", String(category));
  if (brand)            params.set("brand", String(brand));
  if (statut !== "all") params.set("statut", statut);
  return params;
}

export default function ProductsManager({ view, products, movements, total, limit, counts, valeur, resume, failed, categories, marques, can }: Props) {
  const router = useRouter();
  const [loading, startTransition] = useTransition();
  const [search,    setSearch]    = useState(view.q);
  const [flash,     setFlash]     = useState({ message: "", error: false });
  const [adding,    setAdding]    = useState<"product" | "movement" | "slugs" | null>(null);
  const [opened,    setOpened]    = useState<{ product: Product; window: ProductWindow } | null>(null);
  const [exporting, setExporting] = useState(false);

  const timers = useRef<{ search?: ReturnType<typeof setTimeout>; flash?: ReturnType<typeof setTimeout> }>({});
  useEffect(() => { const t = timers.current; return () => { clearTimeout(t.search); clearTimeout(t.flash); }; }, []);

  function showFlash(message: string, error = false) {
    setFlash({ message, error });
    clearTimeout(timers.current.flash);
    timers.current.flash = setTimeout(() => setFlash({ message: "", error: false }), 3500);
  }

  /** Any change but the page number goes back to the first page. */
  function show(patch: Partial<ProductsView>) {
    clearTimeout(timers.current.search);
    const next   = { ...view, q: search.trim(), page: 1, ...patch };
    const params = toParams(next);
    if (next.view !== "stock") params.set("view", next.view);
    if (next.page > 1)         params.set("page", String(next.page));
    startTransition(() => router.push(`/admin/products${params.size ? `?${params}` : ""}`, { scroll: false }));
  }

  function typeSearch(q: string) {
    setSearch(q);
    clearTimeout(timers.current.search);
    timers.current.search = setTimeout(() => show({ q: q.trim() }), 350);
  }

  function saved(message: string) {
    setAdding(null); setOpened(null);
    showFlash(message);
    startTransition(() => router.refresh());
  }

  async function exportCsv() {
    setExporting(true);
    try {
      const res = await fetch(`/api/admin/products/export?${toParams(view)}`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error);
      const url = URL.createObjectURL(await res.blob());
      const a   = document.createElement("a");
      a.href     = url;
      a.download = /filename="(.+?)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "produits.csv";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      showFlash((err instanceof Error && err.message) || "L'export a échoué.", true);
    }
    setExporting(false);
  }

  const isStock    = view.view === "stock";
  const filterName = categories.find(c => c.id === view.category)?.nom ?? marques.find(m => m.id === view.brand)?.nom;
  const filtered   = view.q !== "" || (isStock && (view.statut !== "all" || !!view.category || !!view.brand));
  const close      = () => setOpened(null);

  /** Beside the search on a computer, beside the stock filter on phones */
  const tools = (className: string) => (
    <div className={`flex gap-2 ${className}`}>
      {can.slugs && <button type="button" onClick={() => setAdding("slugs")} aria-label="Adresses" title="Créer les adresses des pages" className={HEADER_BUTTON}><Link2 className="w-4 h-4" /><span className="max-sm:hidden">Adresses</span></button>}
      {can.export && <button type="button" onClick={exportCsv} disabled={exporting} aria-label="Exporter" title="Exporter la liste en CSV" className={HEADER_BUTTON}>{exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}<span className="max-sm:hidden">Exporter</span></button>}
    </div>
  );

  return (
    <div className="space-y-5">
      <Flash {...flash} />

      <PageHeader title="Tous les produits" searchValue={search} onSearchChange={typeSearch} onSearch={e => { e.preventDefault(); show({}); }} searchPlaceholder={isStock ? "Nom ou référence" : "Produit ou référence"}
        extra={isStock && tools("max-sm:hidden")}
        ctaLabel={isStock ? "Ajouter un produit" : "Nouveau mouvement"} ctaShortLabel={isStock ? "Produit" : "Mouvement"} ctaIcon={isStock ? Plus : ArrowRightLeft}
        onCtaClick={() => setAdding(isStock ? "product" : "movement")} />

      {resume && <ProductsStats valeur={valeur} total={counts.products} resume={resume}
        onFilter={statut => { setSearch(""); show({ view: "stock", q: "", category: undefined, brand: undefined, statut }); }} />}

      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <TabBar tabs={[{ key: "stock", label: "Produits", count: counts.products }, { key: "mouvements", label: "Mouvements", count: counts.movements }]}
            active={view.view} onChange={key => show({ view: key === "mouvements" ? "mouvements" : "stock" })} />
          {isStock && (
            <Select aria-label="Niveau de stock" value={view.statut} onChange={e => show({ statut: e.target.value as ProductsView["statut"] })}>
              <option value="all">Tous les stocks</option>
              <option value="disponible">En stock{resume && ` (${resume.niveaux.disponible})`}</option>
              <option value="faible">Stock faible{resume && ` (${resume.niveaux.faible})`}</option>
              <option value="epuise">Épuisés{resume && ` (${resume.niveaux.epuise})`}</option>
            </Select>
          )}
          {isStock && tools("sm:hidden")}
        </div>
        {filtered && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
            {!failed && <p role="status"><strong className="text-slate-900">{total}</strong> résultat{total > 1 ? "s" : ""}{isStock && filterName && ` · ${filterName}`}</p>}
            <button type="button" onClick={() => { setSearch(""); show({ q: "", category: undefined, brand: undefined, statut: "all" }); }} className="h-8 px-2 font-semibold text-slate-600 underline underline-offset-2 hover:text-slate-900">Effacer</button>
          </div>
        )}
      </div>

      {failed ? <Erreur message="La liste n'a pas pu être chargée." onRetry={() => startTransition(() => router.refresh())} />
        : (isStock ? products : movements).length === 0 ? (
          <div className={EMPTY}><Package className="w-10 h-10 opacity-30" /><p className="font-semibold">{isStock ? "Aucun produit trouvé" : "Aucun mouvement trouvé"}</p></div>
        ) : (
          <div inert={loading} aria-busy={loading} className={`transition-opacity ${loading ? "opacity-50" : ""}`}>
            {isStock ? <ProductsTable products={products} canDelete={can.delete} onOpen={(product, window) => setOpened({ product, window })} /> : <MouvementsTable movements={movements} />}
          </div>
        )}

      <Pagination offset={(view.page - 1) * limit} limit={limit} total={total} label={isStock ? "produits" : "mouvements"} loading={loading} onChange={offset => show({ page: offset / limit + 1 })} />

      {/* ── Windows ── */}
      {adding === "product"  && <AddProductModal categories={categories} marques={marques} onClose={() => setAdding(null)} onSaved={() => saved("Produit créé ✓")} />}
      {adding === "movement" && <MouvementModal onClose={() => setAdding(null)} onSaved={saved} />}
      {adding === "slugs" && (
        <Confirmation title="Créer les adresses des pages" message="Chaque produit sans adresse en reçoit une, tirée de son nom. Les adresses existantes ne changent pas." actionLabel="Créer" onClose={() => setAdding(null)}
          onConfirm={async () => {
            const { error, data } = await sendJson("/api/admin/products/generate-slugs", "POST");
            if (error) return error;
            const n = Number(data.updated ?? 0);
            saved(n === 0 ? "Tous les produits ont déjà une adresse" : `${n} adresse${n > 1 ? "s" : ""} créée${n > 1 ? "s" : ""} ✓`);
            return null;
          }} />
      )}
      {opened?.window === "view" && <ProductQuickViewModal product={opened.product} onClose={close} onEdit={() => setOpened({ ...opened, window: "edit" })} />}
      {opened?.window === "edit" && <EditProductModal productId={opened.product.id} reference={opened.product.reference} onClose={close} onSaved={() => saved("Produit enregistré ✓")} />}
      {opened?.window === "qr"   && <ProductQRModal product={opened.product} onClose={close} />}
      {opened?.window === "delete" && (
        <Confirmation title="Supprimer le produit" subtitle={opened.product.nom} message="Il disparaît du site et du stock. Il ne pourra pas être récupéré." actionLabel="Supprimer" danger onClose={close}
          onConfirm={async () => {
            const { error } = await sendJson(`/api/admin/products/${opened.product.id}`, "DELETE");
            if (error) return error;
            saved("Produit supprimé ✓");
            return null;
          }} />
      )}
    </div>
  );
}
