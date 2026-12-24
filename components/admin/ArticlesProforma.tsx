"use client";

import { Minus, Plus, X } from "lucide-react";
import { formatPrice } from "@/lib/utils";
import { ICON_BUTTON } from "@/components/admin/RowMenu";
import { INPUT } from "@/components/admin/ui";

export interface ArticleProforma {
  key:         string;
  produit_id:  number; // 0 for a product outside the catalogue
  variant_id?: number;
  nom:         string;
  reference:   string;
  qty:         number;
  prix:        string; // as typed
  stock:       number | null; // null when the shop does not count it
}

const STEP = "w-10 h-11 inline-flex items-center justify-center rounded-[10px] text-slate-700 hover:bg-slate-200 disabled:opacity-40 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600";

export const montantLigne = (a: ArticleProforma) => a.qty * (Number(a.prix) || 0);

function alerteStock({ produit_id, stock, qty }: ArticleProforma): string {
  if (!produit_id)    return "Hors stock";
  if (stock === null) return "";
  if (stock <= 0)     return "Épuisé en boutique";
  return stock < qty ? `${stock} seulement en stock` : "";
}

/** Lines of a proforma. Unlike a sale, the price is free and the stock is not a limit. */
export default function ArticlesProforma({ items, onChange }: { items: ArticleProforma[]; onChange: (items: ArticleProforma[]) => void }) {
  const update = (item: ArticleProforma, patch: Partial<ArticleProforma>) => onChange(items.map(i => i === item ? { ...i, ...patch } : i));

  return (
    <ul className="divide-y divide-slate-100 text-sm">
      {items.map(item => {
        const nom    = item.nom || "le produit hors stock";
        const alerte = alerteStock(item);
        return (
          <li key={item.key} className="py-3.5 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                {item.produit_id
                  ? <p className="font-semibold text-slate-900 break-words leading-snug">{item.nom}</p>
                  : <input type="text" aria-label="Nom du produit" placeholder="Nom du produit" maxLength={255} autoFocus={!item.nom} value={item.nom}
                      onChange={e => update(item, { nom: e.target.value })} className={`${INPUT} font-semibold placeholder:font-normal`} />}
                {alerte && <p className="mt-0.5 text-[13px] text-amber-800">{alerte}</p>}
              </div>
              <button type="button" aria-label={`Retirer ${nom}`} title="Retirer" onClick={() => onChange(items.filter(i => i !== item))}
                className={`${ICON_BUTTON} shrink-0 -mr-2.5 ${item.produit_id ? "-mt-2.5" : ""}`}><X className="w-4 h-4" /></button>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              <div className="shrink-0 flex items-center rounded-[10px] bg-slate-200/70">
                <button type="button" aria-label={`Un de moins, ${nom}`} disabled={item.qty <= 1} onClick={() => update(item, { qty: item.qty - 1 })} className={STEP}><Minus className="w-3.5 h-3.5" /></button>
                <input type="number" inputMode="numeric" aria-label={`Quantité, ${nom}`} min={1} value={item.qty} onFocus={e => e.target.select()}
                  onChange={e => update(item, { qty: Math.max(1, parseInt(e.target.value, 10) || 1) })}
                  className="w-11 h-11 bg-transparent text-center text-base font-semibold text-slate-900 tabular-nums rounded-[8px] focus:outline-none focus:ring-2 focus:ring-emerald-600 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" />
                <button type="button" aria-label={`Un de plus, ${nom}`} onClick={() => update(item, { qty: item.qty + 1 })} className={STEP}><Plus className="w-3.5 h-3.5" /></button>
              </div>
              <input type="number" inputMode="numeric" min={0} aria-label={`Prix unitaire, ${nom}`} title="Prix unitaire (FCFA)" placeholder="Prix unitaire" value={item.prix}
                onChange={e => update(item, { prix: e.target.value })}
                className={`${INPUT} !w-32 text-right font-semibold placeholder:font-normal tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none`} />
              <p className="ml-auto font-semibold text-slate-900 tabular-nums whitespace-nowrap">{formatPrice(montantLigne(item))}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
