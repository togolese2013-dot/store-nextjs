"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { formatPrice } from "@/lib/utils";

export interface VentesFilters {
  q:        string;
  du:       string; // YYYY-MM-DD
  au:       string;
  vendeur:  string;
  paiement: string;
  statut:   string;
}

export const NO_FILTERS: VentesFilters = { q: "", du: "", au: "", vendeur: "", paiement: "", statut: "" };

const KEYS = Object.keys(NO_FILTERS) as (keyof VentesFilters)[];

export const hasFilters = (f: VentesFilters) => KEYS.some(k => f[k] !== "");

/** Filters as query parameters, used both for the API and the page address. */
export function toParams(f: VentesFilters): URLSearchParams {
  const params = new URLSearchParams();
  for (const k of KEYS) if (f[k]) params.set(k, f[k]);
  return params;
}

export function fromAddress(): VentesFilters {
  const params = new URLSearchParams(window.location.search);
  return KEYS.reduce((f, k) => ({ ...f, [k]: params.get(k) ?? "" }), NO_FILTERS);
}

// Lomé is on UTC all year, like the server dates
const isoDay = (offset = 0) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);

const PERIODES = [
  { label: "Aujourd'hui", range: () => ({ du: isoDay(),                         au: isoDay() }) },
  { label: "7 jours",     range: () => ({ du: isoDay(-6),                       au: isoDay() }) },
  { label: "Ce mois",     range: () => ({ du: `${isoDay().slice(0, 7)}-01`,     au: isoDay() }) },
];

const SELECT = "h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-700 focus:outline-none focus:border-emerald-600 w-full sm:w-auto";

interface Props {
  filters:  VentesFilters;
  onChange: (f: VentesFilters) => void;
  total:    number;
  montant:  number | null;
}

export default function VentesFilterBar({ filters, onChange, total, montant }: Props) {
  const [vendeurs, setVendeurs] = useState<{ id: number | "site"; nom: string }[]>([]);

  useEffect(() => {
    fetch("/api/admin/ventes/vendeurs")
      .then(res => res.ok ? res.json() : { items: [] })
      .then(data => setVendeurs(data.items ?? []))
      .catch(() => {});
  }, []);

  const set = (patch: Partial<VentesFilters>) => onChange({ ...filters, ...patch });

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {PERIODES.map(p => {
          const range  = p.range();
          const active = filters.du === range.du && filters.au === range.au;
          return (
            <button key={p.label} type="button" aria-pressed={active}
              onClick={() => set(active ? { du: "", au: "" } : range)}
              className={`h-10 px-4 rounded-xl text-sm font-semibold border transition-colors ${
                active ? "bg-emerald-800 border-emerald-800 text-white" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}>
              {p.label}
            </button>
          );
        })}
        <label className="flex items-center gap-2 text-sm text-slate-500">
          Du
          <input type="date" value={filters.du} max={filters.au || undefined} onChange={e => set({ du: e.target.value })} className={SELECT} />
        </label>
        <label className="flex items-center gap-2 text-sm text-slate-500">
          au
          <input type="date" value={filters.au} min={filters.du || undefined} onChange={e => set({ au: e.target.value })} className={SELECT} />
        </label>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center">
        <select aria-label="Vendeur" value={filters.vendeur} onChange={e => set({ vendeur: e.target.value })} className={SELECT}>
          <option value="">Tous les vendeurs</option>
          {vendeurs.map(v => <option key={v.id} value={String(v.id)}>{v.nom}</option>)}
        </select>
        <select aria-label="Paiement" value={filters.paiement} onChange={e => set({ paiement: e.target.value })} className={SELECT}>
          <option value="">Tous les paiements</option>
          <option value="complet">Payé en totalité</option>
          <option value="acompte">Acompte</option>
          <option value="non_paye">Non payé</option>
        </select>
        <select aria-label="Statut" value={filters.statut} onChange={e => set({ statut: e.target.value })} className={SELECT}>
          <option value="">Tous les statuts</option>
          <option value="valide">Validé</option>
          <option value="brouillon">Brouillon</option>
          <option value="annule">Annulé</option>
        </select>
        {hasFilters(filters) && (
          <button type="button" onClick={() => onChange(NO_FILTERS)}
            className="h-10 px-3 inline-flex items-center justify-center gap-1.5 rounded-xl text-sm font-semibold text-slate-500 hover:bg-slate-100">
            <X className="w-4 h-4" /> Effacer
          </button>
        )}
      </div>

      {hasFilters(filters) && montant !== null && (
        <p role="status" className="text-sm text-slate-600">
          <strong className="text-slate-900">{total}</strong> vente{total > 1 ? "s" : ""} ·{" "}
          <strong className="text-slate-900 tabular-nums">{formatPrice(montant)}</strong>
          {filters.statut === "" && filters.paiement === "" && <span className="text-slate-400"> (hors ventes annulées)</span>}
        </p>
      )}
    </div>
  );
}
