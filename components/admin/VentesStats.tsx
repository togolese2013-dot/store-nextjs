"use client";

import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, Package, ShoppingCart } from "lucide-react";
import type { VentesJour } from "@/lib/admin-db";
import { formatPrice } from "@/lib/utils";

export interface VentesStatsData {
  ventes_jour_count: number;
  commandes_livrees_jour_count: number;
  depenses_jour_count: number;
  panier_moyen_jour: number | null;
  stock_produits: number;
  stock_epuises: number;
  /** Last 7 days, oldest first: the last one is today */
  jours: VentesJour[];
}

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;
const solde  = (j: VentesJour) => j.ventes + j.rentrees - j.depenses;
type Format  = (n: number) => string;
const signed = (n: number, format: Format = formatPrice) => `${n > 0 ? "+" : "−"} ${format(Math.abs(n))}`;
const day    = (iso: string, weekday: "narrow" | "long") =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("fr-FR", { weekday, timeZone: "UTC" });

/** Change since yesterday; `goodUp` tells whether an increase is good news (left out: neither). */
export function Ecart({ value, goodUp, format }: { value: number; goodUp?: boolean; format?: Format }) {
  if (value === 0) return <p className="mt-1 text-xs text-slate-500">Comme hier</p>;
  return (
    <p className="mt-1 text-xs text-slate-500">
      <span className={`font-semibold tabular-nums whitespace-nowrap ${goodUp === undefined ? "text-slate-700" : value > 0 === goodUp ? "text-emerald-700" : "text-red-700"}`}>{signed(value, format)}</span> / hier
    </p>
  );
}

export function Courbe({ values, className }: { values: number[]; className: string }) {
  const max = Math.max(...values, 0), min = Math.min(...values, 0);
  if (max === min) return null;
  const points = values.map((v, i) => `${(i / (values.length - 1)) * 100},${22 - ((v - min) / (max - min)) * 20}`).join(" ");
  return (
    <svg viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true" className={`mt-2 block w-full h-6 ${className}`}>
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Daily balances around a zero line: a day in deficit goes down. */
function Barres({ jours }: { jours: VentesJour[] }) {
  const values = jours.map(solde);
  const max = Math.max(...values, 0), min = Math.min(...values, 0);
  const range = max - min || 1;
  return (
    <div role="img" className="mt-4 flex-1 flex flex-col"
      aria-label={`Solde des 7 derniers jours : ${jours.map((j, i) => `${day(j.jour, "long")} ${formatPrice(values[i])}`).join(", ")}`}>
      <div className="flex gap-1.5 flex-1 min-h-14">
        {jours.map((j, i) => (
          <div key={j.jour} title={`${day(j.jour, "long")} : ${formatPrice(values[i])}`} className="relative flex-1">
            <div className={`absolute inset-x-0 min-h-[2px] rounded-[3px] ${values[i] < 0 ? "bg-red-300" : i === jours.length - 1 ? "bg-emerald-200" : "bg-emerald-500/70"}`}
              style={{ top: `${((max - Math.max(values[i], 0)) / range) * 100}%`, height: `${(Math.abs(values[i]) / range) * 100}%` }} />
          </div>
        ))}
      </div>
      <div className="flex gap-1.5 mt-1.5 text-[11px] text-emerald-100" aria-hidden="true">
        {jours.map(j => <span key={j.jour} className="flex-1 text-center uppercase">{day(j.jour, "narrow")}</span>)}
      </div>
    </div>
  );
}

export function Carte({ title, icon: Icon, value, color = "text-slate-900", children }: {
  title: string; icon: React.ElementType; value: string; color?: string; children: React.ReactNode;
}) {
  return (
    <div className="min-w-0 bg-white rounded-[12px] p-3 sm:p-4 shadow-sm">
      <p className="flex items-center justify-between gap-1 text-xs font-medium text-slate-500">
        {title} <Icon className="w-4 h-4 shrink-0 text-slate-400" />
      </p>
      <p className={`mt-1 text-base sm:text-xl font-bold ${color} tabular-nums whitespace-nowrap`}>{value}</p>
      {children}
    </div>
  );
}

export default function VentesStats({ stats }: { stats: VentesStatsData }) {
  const { jours } = stats;
  const today = jours[jours.length - 1], hier = jours[jours.length - 2];
  const ecart = solde(today) - solde(hier);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2 sm:gap-3">
      <div className="flex flex-col bg-emerald-800 text-white rounded-[12px] p-4 sm:p-5">
        <p className="text-sm text-emerald-100">Solde du jour</p>
        <p className="mt-0.5 text-3xl font-bold tabular-nums whitespace-nowrap">{formatPrice(solde(today))}</p>
        <p className="mt-1 text-xs text-emerald-100">{ecart === 0 ? "Comme hier" : `${signed(ecart)} par rapport à hier`}</p>
        <Barres jours={jours} />
      </div>

      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        <Carte title="Ventes du jour" icon={ShoppingCart} value={formatPrice(today.ventes)}>
          <Ecart value={today.ventes - hier.ventes} goodUp />
          <Courbe values={jours.map(j => j.ventes)} className="text-emerald-600" />
          <p className="mt-1.5 text-xs text-slate-500">
            {plural(stats.ventes_jour_count, "vente")}
            {stats.commandes_livrees_jour_count > 0 && ` · ${plural(stats.commandes_livrees_jour_count, "commande")}`}
          </p>
          {stats.panier_moyen_jour !== null && <p title="Montant moyen des ventes du jour" className="text-xs text-slate-500">Panier {formatPrice(stats.panier_moyen_jour)}</p>}
        </Carte>

        <Carte title="Dépenses" icon={ArrowUpRight} value={formatPrice(today.depenses)}>
          <Ecart value={today.depenses - hier.depenses} goodUp={false} />
          <Courbe values={jours.map(j => j.depenses)} className="text-red-500" />
          <p className="mt-1.5 text-xs text-slate-500">{plural(stats.depenses_jour_count, "dépense")}</p>
        </Carte>

        <Carte title="Rentrées" icon={ArrowDownLeft} value={formatPrice(today.rentrees)}>
          <p className="mt-1 text-xs text-slate-500">Hier : {formatPrice(hier.rentrees)}</p>
          {today.encaissements > 0 && <p className="text-xs text-slate-500">Dont {formatPrice(today.encaissements)} d&apos;anciennes ventes payées</p>}
        </Carte>

        <Carte title="Produits en stock" icon={Package} value={new Intl.NumberFormat("fr-FR").format(stats.stock_produits)}>
          <p className="mt-1 text-xs text-slate-500">
            {stats.stock_epuises > 0 && <><span className="font-semibold text-red-700">{plural(stats.stock_epuises, "épuisé")}</span> · </>}
            <Link href="/admin/stock-boutique" className="underline underline-offset-2 hover:text-slate-800">Voir le stock</Link>
          </p>
        </Carte>
      </div>
    </div>
  );
}
