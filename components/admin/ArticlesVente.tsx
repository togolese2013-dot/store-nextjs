"use client";

import { Minus, Plus, X } from "lucide-react";
import PrixPromo from "@/components/admin/PrixPromo";
import { formatPrice } from "@/lib/utils";
import { articleKey, type VenteArticle } from "@/lib/vente-brouillon";

const ICON = "shrink-0 inline-flex items-center justify-center rounded-[10px] text-slate-600 hover:bg-slate-200/70 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:opacity-30 w-10 h-10";

/** Lines of a sale, with their quantities. */
export default function ArticlesVente({ items, onChange }: { items: VenteArticle[]; onChange: (items: VenteArticle[]) => void }) {
  function setQty(item: VenteArticle, qty: number) {
    if (Number.isNaN(qty)) return;
    onChange(items.map(i => i === item ? { ...i, qty: Math.max(1, Math.min(i.stock, qty)) } : i));
  }

  return (
    <ul className="divide-y divide-slate-100 text-sm">
      {items.map(item => (
        <li key={articleKey(item)} className="py-3.5 grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_auto_7.5rem_auto] items-center gap-x-3 gap-y-2">
          <div className="min-w-0">
            <p className="font-semibold text-slate-900 break-words leading-snug">{item.nom}</p>
            {item.variant_nom && <p className="text-[13px] text-slate-600">{item.variant_nom}</p>}
            <p className="mt-0.5 text-[13px] text-slate-600 tabular-nums">
              {/* A proforma keeps its own price, whatever the price of the day */}
              {item.prix !== item.catalogue ? `${formatPrice(item.prix)}, au lieu de ${formatPrice(item.catalogue)}` : <PrixPromo prix={item.prix} normal={item.normal} tag={!item.pack} />}
            </p>
          </div>
          <div className="max-sm:order-3 justify-self-start flex items-center rounded-[10px] bg-slate-200/70">
            <button type="button" aria-label={`Un de moins, ${item.nom}`} disabled={item.qty <= 1} onClick={() => setQty(item, item.qty - 1)} className={ICON}><Minus className="w-3.5 h-3.5" /></button>
            <input type="number" inputMode="numeric" aria-label={`Quantité, ${item.nom}`} min={1} max={item.stock} value={item.qty}
              onFocus={e => e.target.select()}
              onChange={e => setQty(item, parseInt(e.target.value, 10))}
              className="w-10 h-10 bg-transparent text-center text-base font-semibold text-slate-900 tabular-nums rounded-[8px] focus:outline-none focus:ring-2 focus:ring-emerald-600 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" />
            <button type="button" aria-label={`Un de plus, ${item.nom}`} disabled={item.qty >= item.stock} onClick={() => setQty(item, item.qty + 1)} className={ICON}><Plus className="w-3.5 h-3.5" /></button>
          </div>
          <p className="max-sm:order-2 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">{formatPrice(item.prix * item.qty)}</p>
          <button type="button" aria-label={`Retirer ${item.nom}`} title="Retirer" onClick={() => onChange(items.filter(i => i !== item))}
            className={`${ICON} max-sm:order-4 justify-self-end -mr-2.5`}><X className="w-4 h-4" /></button>
        </li>
      ))}
    </ul>
  );
}
