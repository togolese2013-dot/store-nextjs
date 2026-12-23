"use client";

import { AlertTriangle, ArrowDownLeft, ArrowUpRight, XCircle } from "lucide-react";
import type { BoutiqueJour, BoutiqueStats } from "@/lib/admin-db";
import { formatPrice } from "@/lib/utils";
import { Carte, Courbe, Ecart } from "@/components/admin/VentesStats";

const number = (n: number) => new Intl.NumberFormat("fr-FR").format(n);
const units  = (n: number) => `${number(n)} unité${Math.abs(n) > 1 ? "s" : ""}`;

/** Share of the stock value that sells, against the share that has not moved for 60 days. */
function Repartition({ total, dormant }: { total: number; dormant: number }) {
  if (total <= 0) return null;
  // Never rounded to 0 or 100 while both parts exist
  const share = dormant <= 0 ? 0 : dormant >= total ? 100 : Math.min(99, Math.max(1, Math.round((dormant / total) * 100)));
  return (
    <div className="mt-auto pt-6">
      <div aria-hidden="true" className="flex gap-[3px] h-3.5">
        {share < 100 && <div className="rounded-[4px] bg-emerald-500/70" style={{ width: `${100 - share}%` }} />}
        {share > 0 && <div className="rounded-[4px] bg-red-300" style={{ width: `${share}%` }} />}
      </div>
      <div className="mt-2 flex justify-between gap-3 text-xs text-emerald-100">
        <p title={formatPrice(total - dormant)}>Se vend<span className="block text-lg font-bold text-white tabular-nums">{100 - share} %</span></p>
        <p title={formatPrice(dormant)} className="text-right">Dort depuis 60 jours<span className="block text-lg font-bold text-white tabular-nums">{share} %</span></p>
      </div>
    </div>
  );
}

interface Props {
  stats:    BoutiqueStats;
  /** Last 7 days, oldest first: the last one is today */
  jours:    BoutiqueJour[];
  onFilter: (filter: "faible" | "epuise") => void;
}

export default function StockBoutiqueStats({ stats, jours, onFilter }: Props) {
  const today = jours[jours.length - 1], hier = jours[jours.length - 2];

  const voir = (filter: "faible" | "epuise", count: number) => count > 0 ? (
    <button type="button" onClick={() => onFilter(filter)} className="mt-1 text-xs text-slate-500 underline underline-offset-2 hover:text-slate-800">
      Voir les produits
    </button>
  ) : <p className="mt-1 text-xs text-slate-500">Aucun produit</p>;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2 sm:gap-3">
      <div className="flex flex-col bg-emerald-800 text-white rounded-[12px] p-4 sm:p-5">
        <p className="text-sm text-emerald-100">Valeur du stock</p>
        <p className="mt-0.5 text-3xl font-bold tabular-nums whitespace-nowrap">{formatPrice(stats.valeur_boutique)}</p>
        <p className="mt-1 text-xs text-emerald-100">{number(stats.total_produits)} produits</p>
        <Repartition total={stats.valeur_boutique} dormant={stats.valeur_dormante} />
      </div>

      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        <Carte title="Sorties du jour" icon={ArrowUpRight} value={units(today.sorties)}>
          <Ecart value={today.sorties - hier.sorties} format={number} />
          <Courbe values={jours.map(j => j.sorties)} className="text-red-500" />
        </Carte>

        <Carte title="Entrées du jour" icon={ArrowDownLeft} value={units(today.entrees)}>
          <p className="mt-1 text-xs text-slate-500">Hier : {units(hier.entrees)}</p>
          <Courbe values={jours.map(j => j.entrees)} className="text-emerald-600" />
        </Carte>

        <Carte title="Stock faible" icon={AlertTriangle} value={number(stats.stock_faible)} color={stats.stock_faible > 0 ? "text-amber-800" : undefined}>
          {voir("faible", stats.stock_faible)}
        </Carte>

        <Carte title="Épuisés" icon={XCircle} value={number(stats.epuises)} color={stats.epuises > 0 ? "text-red-700" : undefined}>
          {voir("epuise", stats.epuises)}
        </Carte>
      </div>
    </div>
  );
}
