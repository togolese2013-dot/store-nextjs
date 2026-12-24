"use client";

import { AlertTriangle, ArrowDownLeft, ArrowUpRight, XCircle } from "lucide-react";
import { formatPrice } from "@/lib/utils";
import type { MagasinResume } from "@/lib/admin-db";
import { Carte, Courbe, Ecart } from "@/components/admin/VentesStats";

const number = (n: number) => new Intl.NumberFormat("fr-FR").format(n);
const units  = (n: number) => `${number(n)} unité${n > 1 ? "s" : ""}`;

/** Share of the products in stock, low and sold out. */
function Repartition({ niveaux }: { niveaux: MagasinResume["niveaux"] }) {
  const parts = [
    { label: "En stock", value: niveaux.disponible, color: "bg-emerald-400" },
    { label: "Faible",   value: niveaux.faible,     color: "bg-amber-300" },
    { label: "Épuisés",  value: niveaux.epuise,     color: "bg-red-300" },
  ];
  if (parts.every(p => p.value <= 0)) return null;
  return (
    <div className="mt-auto pt-6">
      <div aria-hidden="true" className="flex gap-[3px] h-3.5">
        {parts.filter(p => p.value > 0).map(p => <div key={p.label} className={`min-w-1 rounded-[4px] ${p.color}`} style={{ flexGrow: p.value, flexBasis: 0 }} />)}
      </div>
      <div className="mt-2 flex justify-between gap-3 text-xs text-emerald-100">
        {parts.map(p => (
          <p key={p.label}>
            <span className="flex items-center gap-1.5"><span aria-hidden="true" className={`w-2 h-2 rounded-full ${p.color}`} />{p.label}</span>
            <span className="block text-lg font-bold text-white tabular-nums">{number(p.value)}</span>
          </p>
        ))}
      </div>
    </div>
  );
}

export default function ProductsStats({ valeur, total, resume, onFilter }: {
  valeur: number; total: number; resume: MagasinResume; onFilter: (statut: "faible" | "epuise") => void;
}) {
  const { niveaux, jours } = resume;
  const today = jours[jours.length - 1], hier = jours[jours.length - 2];
  const voir = (statut: "faible" | "epuise") => niveaux[statut] > 0
    ? <button type="button" onClick={() => onFilter(statut)} className="mt-1 text-xs text-slate-500 underline underline-offset-2 hover:text-slate-800">Voir les produits</button>
    : <p className="mt-1 text-xs text-slate-500">Aucun produit</p>;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2 sm:gap-3">
      <div className="flex flex-col bg-emerald-800 text-white rounded-[12px] p-4 sm:p-5">
        <p className="text-sm text-emerald-100">Valeur du stock</p>
        <p className="mt-0.5 text-3xl font-bold tabular-nums whitespace-nowrap">{formatPrice(valeur)}</p>
        <p className="mt-1 text-xs text-emerald-100">{number(total)} produits</p>
        <Repartition niveaux={niveaux} />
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
        <Carte title="Stock faible" icon={AlertTriangle} value={number(niveaux.faible)} color={niveaux.faible > 0 ? "text-amber-800" : undefined}>{voir("faible")}</Carte>
        <Carte title="Épuisés" icon={XCircle} value={number(niveaux.epuise)} color={niveaux.epuise > 0 ? "text-red-700" : undefined}>{voir("epuise")}</Carte>
      </div>
    </div>
  );
}
