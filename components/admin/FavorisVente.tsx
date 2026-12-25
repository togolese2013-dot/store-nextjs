import Image from "next/image";
import { Package, Plus } from "lucide-react";
import type { BoutiqueStockItem } from "@/lib/admin-db";
import { formatPrice } from "@/lib/utils";
import { articleKey, type VenteArticle } from "@/lib/vente-brouillon";
import { prixVente } from "@/lib/ventes-regles";

/** Very wide screens show 6, so that every row is full. */
export const FAVORIS_MAX = 8;

/** Best sellers as product cards: one press adds the product to the sale. Hidden on phones, where the room goes to the sale itself. */
export default function FavorisVente({ produits, items, onChoose }: {
  produits: BoutiqueStockItem[]; items: VenteArticle[]; onChoose: (p: BoutiqueStockItem) => void;
}) {
  if (produits.length === 0) return null;

  return (
    <div className="max-sm:hidden mt-4">
      <h3 className="mb-2 text-sm font-semibold text-slate-700">Favoris</h3>
      <ul className="grid grid-cols-4 2xl:grid-cols-6 gap-2.5 2xl:[&>:nth-child(n+7)]:hidden">
        {produits.map(p => {
          const key = articleKey(p);
          const qty = items.find(i => articleKey(i) === key)?.qty ?? 0;
          const max = qty >= p.quantite;
          return (
            <li key={key} className="min-w-0">
              <button type="button" onClick={() => onChoose(p)} disabled={max} title={p.nom}
                aria-label={`Ajouter ${p.nom}, ${formatPrice(prixVente(p))}${qty ? `, ${qty} dans la vente` : ""}${max ? ", stock atteint" : ""}`}
                className={`group w-full h-full flex flex-col overflow-hidden rounded-[12px] bg-white text-left transition-shadow
                  enabled:hover:shadow-md disabled:cursor-not-allowed focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600
                  ${qty ? "ring-2 ring-emerald-700" : "ring-1 ring-slate-200"}`}>
                {/* The photo fills the whole frame, edge to edge */}
                <span className="relative block w-full aspect-square overflow-hidden bg-slate-100">
                  {p.image_url
                    ? <Image src={p.image_url} alt="" fill sizes="180px" className="object-cover transition-transform duration-300 motion-safe:group-enabled:group-hover:scale-105" />
                    : <Package className="absolute inset-0 m-auto w-8 h-8 text-slate-400" aria-hidden="true" />}
                  <span aria-hidden="true" className={`absolute right-1.5 bottom-1.5 min-w-8 h-8 px-1.5 inline-flex items-center justify-center rounded-full shadow-md text-sm font-bold tabular-nums
                    ${qty ? "bg-emerald-800 text-white" : "bg-white text-emerald-800"}`}>
                    {qty || <Plus className="w-[18px] h-[18px]" />}
                  </span>
                </span>
                <span className="flex-1 flex flex-col p-2.5">
                  <span className="text-[13px] leading-snug text-slate-700 line-clamp-2 break-words">{p.nom}</span>
                  <span className="mt-auto pt-1 text-sm font-bold text-slate-900 tabular-nums">{formatPrice(prixVente(p))}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
