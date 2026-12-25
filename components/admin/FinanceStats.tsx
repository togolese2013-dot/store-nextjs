"use client";

import { ArrowDownLeft, ArrowUpRight, Lock, Scale } from "lucide-react";
import type { FinanceStats as Soldes } from "@/lib/admin-db";
import type { FinanceMois } from "@/lib/finance";
import { formatPrice } from "@/lib/utils";
import { Carte, Courbe } from "@/components/admin/VentesStats";
import { jourLabel } from "@/components/admin/FinanceTable";

const signed = (n: number) => `${n < 0 ? "−" : "+"} ${formatPrice(Math.abs(n))}`;

/** Change since the same days of the previous month. */
function Evolution({ value, goodUp, mois }: { value: number; goodUp: boolean; mois: string }) {
  if (value === 0) return <p className="mt-1 text-xs text-slate-500">Comme en {mois}</p>;
  return (
    <p className="mt-1 text-xs text-slate-500" title="Comparé aux mêmes jours du mois précédent">
      <span className={`font-semibold tabular-nums whitespace-nowrap ${value > 0 === goodUp ? "text-emerald-700" : "text-red-700"}`}>{signed(value)}</span> / {mois}
    </p>
  );
}

/** Where the money is: the empty accounts are only named. */
function Comptes({ soldes }: { soldes: Soldes }) {
  const comptes = [
    { label: "Espèces, toutes les caisses", vide: "Espèces", solde: soldes.especes,           color: "bg-emerald-200" },
    { label: "Mix by Yas", vide: "Mix by Yas", solde: soldes.mix_by_yas,        color: "bg-amber-400" },
    { label: "Moov Money", vide: "Moov Money", solde: soldes.moov_money,        color: "bg-sky-300" },
    { label: "Virement",   vide: "Virement",   solde: soldes.virement_bancaire, color: "bg-slate-300" },
  ];
  const used  = comptes.filter(c => Math.round(c.solde) !== 0);
  const empty = comptes.filter(c => Math.round(c.solde) === 0);
  return (
    <div className="mt-auto pt-5">
      <div aria-hidden="true" className="flex gap-[3px] h-3">
        {used.filter(c => c.solde > 0).map(c => <div key={c.label} className={`rounded-[4px] min-w-1.5 ${c.color}`} style={{ flexGrow: c.solde, flexBasis: 0 }} />)}
      </div>
      <ul className="mt-2.5 space-y-1 text-sm">
        {used.map(c => (
          <li key={c.label} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 text-emerald-100"><span aria-hidden="true" className={`w-2 h-2 rounded-[3px] ${c.color}`} />{c.label}</span>
            <span className="font-bold tabular-nums whitespace-nowrap">{formatPrice(c.solde).replace("-", "− ")}</span>
          </li>
        ))}
      </ul>
      {empty.length > 0 && <p className="mt-1.5 text-xs text-emerald-100">Vide : {empty.map(c => c.vide).join(", ")}</p>}
    </div>
  );
}

interface Props {
  soldes:    Soldes;
  mois:      FinanceMois;
  canClose:  boolean;
  onCloture: () => void;
}

export default function FinanceStats({ soldes, mois, canClose, onCloture }: Props) {
  const { jours } = mois;
  const today     = jours[jours.length - 1];
  const reste     = mois.entrees - mois.depenses;
  const avant     = mois.entrees_precedent - mois.depenses_precedent;
  const [y, m]    = jours[0].jour.split("-").map(Number);
  const precedent = new Date(Date.UTC(y, m - 2, 1)).toLocaleDateString("fr-FR", { month: "long", timeZone: "UTC" });
  const courbe    = (key: "entrees" | "depenses", color: string) => jours.length > 1 && <Courbe values={jours.map(j => j[key])} className={color} />;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2 sm:gap-3">
      <div className="flex flex-col bg-emerald-800 text-white rounded-[12px] p-4 sm:p-5">
        <p className="text-sm text-emerald-100">Argent disponible</p>
        <p className="mt-0.5 text-3xl font-bold tabular-nums whitespace-nowrap">{formatPrice(soldes.solde_net).replace("-", "− ")}</p>
        <p className="mt-1 text-xs text-emerald-100">{signed(today.entrees - today.depenses)} aujourd&apos;hui</p>
        <Comptes soldes={soldes} />
      </div>

      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        <Carte title="Entrées du mois" icon={ArrowDownLeft} value={formatPrice(mois.entrees)}>
          <Evolution value={mois.entrees - mois.entrees_precedent} goodUp mois={precedent} />
          {courbe("entrees", "text-emerald-600")}
        </Carte>

        <Carte title="Dépenses du mois" icon={ArrowUpRight} value={formatPrice(mois.depenses)}>
          <Evolution value={mois.depenses - mois.depenses_precedent} goodUp={false} mois={precedent} />
          {courbe("depenses", "text-red-500")}
        </Carte>

        <Carte title="Reste du mois" icon={Scale} value={signed(reste)} color={reste < 0 ? "text-red-700" : undefined}>
          <p className="mt-1 text-xs text-slate-500" title="Aux mêmes jours du mois précédent"><span className="capitalize">{precedent}</span> : <span className="whitespace-nowrap">{signed(avant)}</span></p>
        </Carte>

        <Carte title="Clôture de caisse" icon={Lock} value={mois.derniere_cloture ? jourLabel(mois.derniere_cloture) : "Jamais faite"}>
          <button type="button" onClick={onCloture} className="mt-1 text-left text-xs text-slate-500 underline underline-offset-2 hover:text-slate-800">
            {canClose ? "Compter la caisse principale" : "Voir les clôtures"}
          </button>
        </Carte>
      </div>
    </div>
  );
}
