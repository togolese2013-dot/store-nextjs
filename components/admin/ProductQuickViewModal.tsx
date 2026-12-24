"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, Package, Pencil } from "lucide-react";
import { finalPrice, formatPrice, type Product } from "@/lib/utils";
import Fenetre from "@/components/admin/Fenetre";
import { niveau, photoUrl } from "@/components/admin/produitStock";
import { Tag } from "@/components/admin/VentesTable";
import { PRIMARY, SECONDARY } from "@/components/admin/ui";

interface Stocks { magasin: number; boutique: number; variantes: number }

const ARROW = "absolute top-1/2 -translate-y-1/2 w-9 h-9 inline-flex items-center justify-center rounded-[10px] bg-white/95 text-slate-700 shadow-sm hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600";

export default function ProductQuickViewModal({ product, onClose, onEdit }: { product: Product; onClose: () => void; onEdit: () => void }) {
  const externe = !!product.entrepot_id;
  // With variants, the stock is the sum of theirs. null while loading
  const [stocks, setStocks] = useState<Stocks | null>(null);
  const [index,  setIndex]  = useState(0);

  useEffect(() => {
    if (externe) return;
    let current = true;
    const alone = { magasin: Number(product.stock_magasin ?? 0), boutique: Number(product.stock_boutique ?? 0), variantes: 0 };
    fetch(`/api/admin/products/${product.id}/variants`).then(r => r.ok ? r.json() : [])
      .then((list: { stock: number; stock_boutique: number }[]) => {
        if (!current) return;
        setStocks(Array.isArray(list) && list.length ? {
          magasin:   list.reduce((sum, v) => sum + Number(v.stock), 0),
          boutique:  list.reduce((sum, v) => sum + Number(v.stock_boutique ?? 0), 0),
          variantes: list.length,
        } : alone);
      })
      .catch(() => { if (current) setStocks(alone); });
    return () => { current = false; };
  }, [product, externe]);

  const photos = [product.image_url, ...(product.images ?? []).filter(url => url !== product.image_url)].map(photoUrl).filter((u): u is string => !!u);
  const photo  = photos[index];
  const step   = (by: number) => setIndex(i => (i + by + photos.length) % photos.length);

  return (
    <Fenetre title={product.nom} subtitle={[product.reference, product.categorie_nom].filter(Boolean).join(" · ")} wide onClose={onClose}>
      <div className="grid md:grid-cols-[260px_minmax(0,1fr)] gap-6">
        <div>
          <div className="relative aspect-square max-md:max-w-72 mx-auto rounded-[12px] bg-slate-100 overflow-hidden">
            {photo
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={photo} alt={product.nom} className="w-full h-full object-contain" />
              : <span className="w-full h-full flex items-center justify-center text-slate-400"><Package className="w-12 h-12" /></span>}
            {photos.length > 1 && (
              <>
                <button type="button" aria-label="Photo précédente" onClick={() => step(-1)} className={`${ARROW} left-2`}><ChevronLeft className="w-4 h-4" /></button>
                <button type="button" aria-label="Photo suivante" onClick={() => step(1)} className={`${ARROW} right-2`}><ChevronRight className="w-4 h-4" /></button>
              </>
            )}
          </div>
          {photos.length > 1 && (
            <div className="mt-2 flex flex-wrap justify-center gap-1.5">
              {photos.map((url, i) => (
                <button key={url + i} type="button" aria-label={`Photo ${i + 1}`} aria-pressed={i === index} onClick={() => setIndex(i)}
                  className={`w-11 h-11 rounded-[8px] bg-slate-100 overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${i === index ? "ring-2 ring-emerald-700" : ""}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt="" className="w-full h-full object-contain" />
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="min-w-0 space-y-4">
          <div>
            <p className="text-2xl font-bold text-slate-900 tabular-nums">{formatPrice(finalPrice(product))}</p>
            {product.remise > 0 && <p className="mt-0.5 text-sm text-slate-600"><s>{formatPrice(product.prix_unitaire)}</s> · remise de {formatPrice(product.remise)}</p>}
          </div>

          {externe
            ? <p className="text-sm text-slate-600">Produit externe{product.entrepot_nom ? `, récupéré chez ${product.entrepot_nom}` : ""}.</p>
            : (
              <div className="grid grid-cols-2 gap-2">
                {([["Stock magasin", stocks?.magasin], ["Stock boutique", stocks?.boutique]] as const).map(([label, value]) => (
                  <div key={label} className="p-3 rounded-[12px] bg-slate-100">
                    <p className="text-xs font-medium text-slate-600">{label}</p>
                    <p className="my-0.5 text-xl font-bold text-slate-900 tabular-nums">{value ?? "…"}</p>
                    {value !== undefined && <Tag {...niveau(value)} />}
                  </div>
                ))}
                {!!stocks?.variantes && <p className="col-span-2 text-xs text-slate-600">Total de {stocks.variantes} variante{stocks.variantes > 1 ? "s" : ""}</p>}
              </div>
            )}

          {product.description && <p className="text-sm text-slate-700 leading-relaxed break-words">{product.description}</p>}

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onEdit} className={`${PRIMARY} flex-1`}><Pencil className="w-4 h-4" /> Modifier</button>
            <a href={`/products/${product.slug || product.reference}`} target="_blank" rel="noopener" className={`${SECONDARY} flex-1 whitespace-nowrap`}><ExternalLink className="w-4 h-4" /> Voir sur le site</a>
          </div>
        </div>
      </div>
    </Fenetre>
  );
}
