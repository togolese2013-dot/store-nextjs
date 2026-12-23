"use client";

import Image from "next/image";
import { ArrowDownLeft, Package } from "lucide-react";
import type { BoutiqueStockItem } from "@/lib/admin-db";
import { formatPrice } from "@/lib/utils";
import { AMBER, GREEN, GREY, RED, Tag } from "@/components/admin/VentesTable";
import { ICON_BUTTON } from "@/components/admin/RowMenu";

/** Variants and supplier products have their stock elsewhere: nothing can be taken out here. */
export const canWithdraw = (item: BoutiqueStockItem) => !item.externe && !item.variant_id && item.quantite > 0;

/** Everything a row shows, worked out once for the table and the phone cards. */
function describe(item: BoutiqueStockItem) {
  if (item.externe) return { stock: "—", valeur: "—", statut: { label: "Externe", color: GREY }, detail: item.entrepot_nom ? `Chez ${item.entrepot_nom}` : "" };
  const low = item.quantite <= item.seuil_alerte;
  return {
    stock:  new Intl.NumberFormat("fr-FR").format(item.quantite),
    valeur: formatPrice(item.valeur),
    statut: item.quantite === 0 ? { label: "Épuisé", color: RED } : low ? { label: "Stock faible", color: AMBER } : { label: "En stock", color: GREEN },
    detail: item.quantite > 0 && low ? `Alerte à ${item.seuil_alerte}` : "",
  };
}

function Photo({ item }: { item: BoutiqueStockItem }) {
  const src = item.image_url && (item.image_url.startsWith("http") ? item.image_url : `/uploads/${item.image_url}`);
  return (
    <span className="relative w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-[8px] bg-slate-100 text-slate-400 overflow-hidden">
      {src ? <Image src={src} alt="" fill sizes="40px" className="object-contain p-1" /> : <Package className="w-5 h-5" />}
    </span>
  );
}

const HEADERS = ["Produit", "Catégorie", "Prix", "Stock", "Statut", "Valeur"];
const RIGHT   = ["Prix", "Stock", "Valeur", "Actions"];

export default function StockBoutiqueTable({ items, onWithdraw }: {
  items: BoutiqueStockItem[];
  /** Left out when the user may not change the stock */
  onWithdraw?: (item: BoutiqueStockItem) => void;
}) {
  const key = (item: BoutiqueStockItem) => `${item.produit_id}_${item.variant_id ?? 0}`;
  const withdraw = (item: BoutiqueStockItem) => onWithdraw && canWithdraw(item) && (
    <button type="button" onClick={() => onWithdraw(item)} aria-label={`Retirer du stock : ${item.nom}`} title="Retirer du stock" className={ICON_BUTTON}>
      <ArrowDownLeft className="w-4 h-4" />
    </button>
  );

  return (
    <>
      {/* ── Phones, tablets and narrow windows ── */}
      <div className="xl:hidden grid md:grid-cols-2 gap-2">
        {items.map(item => {
          const v = describe(item);
          const button = withdraw(item);
          return (
            <div key={key(item)} className="min-w-0 bg-white rounded-[12px] shadow-sm p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                <span className="min-w-0 break-words">{[item.reference, item.categorie_nom].filter(Boolean).join(" · ")}</span>
                <Tag {...v.statut} />
              </div>
              <div className="mt-2 flex gap-3">
                <Photo item={item} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 break-words leading-snug font-semibold text-slate-900">{item.nom}</span>
                    <span className="shrink-0 text-lg font-bold text-slate-900 tabular-nums"><span className="sr-only">Stock : </span>{v.stock}</span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap justify-between gap-x-3 text-xs text-slate-600">
                    <span>{[formatPrice(item.prix_unitaire), v.detail].filter(Boolean).join(" · ")}</span>
                    {!item.externe && <span>Valeur {v.valeur}</span>}
                  </div>
                </div>
              </div>
              {button && <div className="flex justify-end -mr-2 -mb-1.5">{button}</div>}
            </div>
          );
        })}
      </div>

      {/* ── Desktop ── */}
      <div className="hidden xl:block bg-white rounded-[12px] shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-200/70 text-slate-700">
            <tr>
              {(onWithdraw ? [...HEADERS, "Actions"] : HEADERS).map(h => (
                <th key={h} scope="col" className={`px-2.5 2xl:px-4 py-3 text-[13px] font-semibold whitespace-nowrap ${RIGHT.includes(h) ? "text-right" : "text-left"}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.map(item => {
              const v = describe(item);
              const cell = "px-2.5 2xl:px-4 py-3 align-top", second = "mt-0.5 text-[13px] text-slate-600";
              return (
                <tr key={key(item)} className="hover:bg-slate-50 transition-colors">
                  <td className={cell}>
                    <div className="flex gap-3">
                      <Photo item={item} />
                      <div className="min-w-0"><p className="font-semibold text-slate-900 break-words leading-snug">{item.nom}</p><p className={second}>{item.reference}</p></div>
                    </div>
                  </td>
                  <td className={`${cell} text-slate-700 leading-snug`}>{item.categorie_nom || "—"}</td>
                  <td className={`${cell} text-right text-slate-700 tabular-nums whitespace-nowrap`}>{formatPrice(item.prix_unitaire)}</td>
                  <td className={`${cell} text-right text-base font-bold text-slate-900 tabular-nums`}>{v.stock}</td>
                  <td className={cell}><Tag {...v.statut} /><p className={second}>{v.detail}</p></td>
                  <td className={`${cell} text-right font-bold text-slate-900 tabular-nums whitespace-nowrap`}>{v.valeur}</td>
                  {onWithdraw && <td className="px-2 py-2 align-top text-right">{withdraw(item)}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
