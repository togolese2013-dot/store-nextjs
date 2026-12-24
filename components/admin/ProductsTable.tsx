"use client";

import { Eye, Package, Pencil, QrCode, Trash2 } from "lucide-react";
import { finalPrice, formatPrice, type Product } from "@/lib/utils";
import { niveau, photoUrl, stockOf } from "@/components/admin/produitStock";
import RowMenu, { ICON_BUTTON } from "@/components/admin/RowMenu";
import { Tag } from "@/components/admin/VentesTable";
import { CARD, THEAD } from "@/components/admin/ui";

export type ProductWindow = "view" | "edit" | "qr" | "delete";

export function PhotoProduit({ url }: { url: string | null | undefined }) {
  const src = photoUrl(url);
  return (
    <span className="w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-[8px] bg-slate-100 text-slate-400 overflow-hidden">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src ? <img src={src} alt="" loading="lazy" className="w-full h-full object-contain p-1" /> : <Package className="w-5 h-5" />}
    </span>
  );
}

const HEADERS = ["Produit", "Catégorie", "Prix", "Stock", "Statut", "Actions"];
const RIGHT   = ["Prix", "Stock", "Actions"];

export default function ProductsTable({ products, canDelete, onOpen }: { products: Product[]; canDelete: boolean; onOpen: (product: Product, window: ProductWindow) => void }) {
  const actions = (p: Product) => (
    <div className="flex items-center justify-end gap-0.5">
      <button type="button" onClick={() => onOpen(p, "view")} aria-label={`Voir ${p.nom}`} title="Voir" className={ICON_BUTTON}><Eye className="w-4 h-4" /></button>
      <RowMenu name={p.nom} overline={p.reference} title={p.nom} amount={formatPrice(finalPrice(p))} actions={[
        { label: "Modifier", icon: Pencil, run: () => onOpen(p, "edit") },
        { label: "Code QR", icon: QrCode, run: () => onOpen(p, "qr") },
        ...(canDelete ? [{ label: "Supprimer", icon: Trash2, run: () => onOpen(p, "delete"), danger: true }] : []),
      ]} />
    </div>
  );
  const prix = (p: Product) => <>{formatPrice(finalPrice(p))}{p.remise > 0 && <s className="ml-1.5 text-xs text-slate-500">{formatPrice(p.prix_unitaire)}</s>}</>;

  return (
    <>
      {/* ── Phones, tablets and narrow windows ── */}
      <div className="xl:hidden grid md:grid-cols-2 gap-2">
        {products.map(p => {
          const stock = stockOf(p);
          return (
            <div key={p.id} className={`min-w-0 ${CARD} p-3.5`}>
              <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                <span className="min-w-0 break-words">{[p.reference, p.categorie_nom].filter(Boolean).join(" · ")}</span>
                <Tag {...niveau(stock)} />
              </div>
              <div className="mt-2 flex gap-3">
                <PhotoProduit url={p.image_url} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 break-words leading-snug font-semibold text-slate-900">{p.nom}</span>
                    <span className="shrink-0 text-lg font-bold text-slate-900 tabular-nums"><span className="sr-only">Stock : </span>{stock ?? "—"}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 -mr-2 -mb-1.5">
                    <p className="min-w-0 text-sm text-slate-700 tabular-nums">{prix(p)}</p>
                    {actions(p)}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* ── Desktop ── */}
      <div className={`hidden xl:block ${CARD} overflow-x-auto`}>
        <table className="w-full text-sm">
          <thead className={THEAD}>
            <tr>{HEADERS.map(h => <th key={h} scope="col" className={`px-2.5 2xl:px-4 py-3 text-[13px] font-semibold whitespace-nowrap ${RIGHT.includes(h) ? "text-right" : "text-left"}`}>{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {products.map(p => {
              const stock = stockOf(p), cell = "px-2.5 2xl:px-4 py-3 align-top";
              return (
                <tr key={p.id} className="hover:bg-slate-50 transition-colors">
                  <td className={cell}>
                    <div className="flex gap-3">
                      <PhotoProduit url={p.image_url} />
                      <div className="min-w-0"><p className="font-semibold text-slate-900 break-words leading-snug">{p.nom}</p><p className="mt-0.5 text-[13px] text-slate-600">{p.reference}</p></div>
                    </div>
                  </td>
                  <td className={`${cell} text-slate-700 leading-snug`}>{p.categorie_nom || "—"}</td>
                  <td className={`${cell} text-right text-slate-700 tabular-nums whitespace-nowrap`}>{prix(p)}</td>
                  <td className={`${cell} text-right text-base font-bold text-slate-900 tabular-nums`}>{stock ?? "—"}</td>
                  <td className={cell}><Tag {...niveau(stock)} />{p.entrepot_nom && <p className="mt-0.5 text-[13px] text-slate-600">Chez {p.entrepot_nom}</p>}</td>
                  <td className="px-2 py-2 align-top">{actions(p)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
