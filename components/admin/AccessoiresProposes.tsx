"use client";

import { useMemo } from "react";
import { Plus } from "lucide-react";
import type { BoutiqueStockItem } from "@/lib/admin-db";
import { formatPrice } from "@/lib/utils";
import { articleKey, type VenteArticle } from "@/lib/vente-brouillon";
import { prixVente } from "@/lib/ventes-regles";

const MAX = 4;

/** Accessories that go with the articles of the sale, in stock and not taken yet. */
export default function AccessoiresProposes({ items, stock, accessoires, onChoose }: {
  items: VenteArticle[]; stock: BoutiqueStockItem[]; accessoires: Record<number, number[]>; onChoose: (p: BoutiqueStockItem) => void;
}) {
  const proposes = useMemo(() => {
    const vendus = new Set(items.flatMap(i => (i.pack ? i.pack.composants.map(c => c.produit_id) : [i.produit_id])));
    const wanted = new Set([...vendus].flatMap(id => accessoires[id] ?? []).filter(id => !vendus.has(id)));
    return [...wanted].flatMap(id => stock.filter(p => p.produit_id === id && p.quantite > 0)).slice(0, MAX);
  }, [items, stock, accessoires]);
  if (proposes.length === 0) return null;

  return (
    <div className="pb-4">
      <h3 className="mb-2 text-sm font-semibold text-slate-700">À proposer avec</h3>
      <ul className="flex flex-wrap gap-2">
        {proposes.map(p => (
          <li key={articleKey(p)} className="max-w-full">
            <button type="button" onClick={() => onChoose(p)}
              className="min-h-11 max-w-full px-3 py-2 inline-flex items-center gap-2 rounded-[10px] bg-emerald-100 text-left text-sm text-emerald-800 hover:bg-emerald-200 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
              <Plus className="w-4 h-4 shrink-0" />
              <span className="min-w-0 break-words leading-snug"><b className="font-semibold">{p.nom}</b>{p.variant_nom && `, ${p.variant_nom}`}</span>
              <span className="shrink-0 font-semibold tabular-nums">{formatPrice(prixVente(p))}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
