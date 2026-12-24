"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import type { Category } from "@/lib/utils";
import { Erreur } from "@/components/admin/Fenetre";
import ProductForm, { type ProductData } from "@/components/admin/ProductForm";

/** Every field of the form is saved: one left out here would be erased by the next save. */
function toForm(p: Record<string, unknown>): ProductData & { id: number } {
  const text   = (v: unknown) => typeof v === "string" ? v : "";
  const number = (v: unknown, empty: number | "" = "") => v === null || v === undefined || v === "" ? empty : Number(v);
  let images: unknown = p.images_json;
  if (typeof images === "string") { try { images = JSON.parse(images || "[]"); } catch { images = []; } }
  return {
    id:                 Number(p.id),
    reference:          text(p.reference),
    slug:               text(p.slug),
    nom:                text(p.nom),
    description:        text(p.description),
    description_longue: text(p.description_longue),
    categorie_id:       number(p.categorie_id),
    marque_id:          number(p.marque_id),
    prix_unitaire:      number(p.prix_unitaire, 0),
    stock_magasin:      number(p.stock_magasin, 0),
    stock_boutique:     number(p.stock_boutique, 0),
    stock_minimum:      number(p.stock_minimum, 5),
    remise:             number(p.remise, 0),
    neuf:               Boolean(p.neuf),
    actif:              Boolean(p.actif),
    image_url:          text(p.image_url) || text(p.image),
    images:             Array.isArray(images) ? images.filter((u): u is string => typeof u === "string") : [],
    entrepot_id:        p.entrepot_id ? Number(p.entrepot_id) : null,
    prix_entrepot:      number(p.prix_entrepot),
    prod_condition:     p.prod_condition === "occasion" || p.prod_condition === "reconditionne" ? p.prod_condition : "neuf",
  };
}

interface Data { initial: ProductData & { id: number }; categories: Category[]; marques: { id: number; nom: string }[] }

async function json(url: string) {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

/** Edit form of a product, always filled with its latest version. */
export default function ProductEditor({ productId, externe = false, onSaved, onCancel }: { productId: number; externe?: boolean; onSaved: () => void; onCancel: () => void }) {
  const [data,  setData]  = useState<Data | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    setError(false);
    try {
      const [product, categories, marques] = await Promise.all([
        json(`/api/admin/products/${productId}`),
        json("/api/admin/categories"),
        json("/api/admin/marques").catch(() => ({ data: [] })),
      ]);
      setData({ initial: toForm(product.product), categories: categories.data ?? [], marques: marques.data ?? [] });
    } catch { setError(true); }
  }, [productId]);

  useEffect(() => { load(); }, [load]);

  if (error) return <Erreur message="Le produit n'a pas pu être chargé." onRetry={load} />;
  if (!data) return <p role="status" className="py-20 flex justify-center text-slate-500"><Loader2 className="w-8 h-8 animate-spin" /><span className="sr-only">Chargement…</span></p>;
  return <ProductForm {...data} version={externe ? "externe" : "complete"} onSaved={onSaved} onCancel={onCancel} />;
}
