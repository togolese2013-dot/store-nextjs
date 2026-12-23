"use client";

import { useEffect, useRef, useState } from "react";
import { SlidersHorizontal, X } from "lucide-react";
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
  { key: "today", label: "Aujourd'hui", range: () => ({ du: isoDay(),                     au: isoDay() }) },
  { key: "week",  label: "7 jours",     range: () => ({ du: isoDay(-6),                   au: isoDay() }) },
  { key: "month", label: "Ce mois",     range: () => ({ du: `${isoDay().slice(0, 7)}-01`, au: isoDay() }) },
];

const PAIEMENTS: Record<string, string> = { complet: "Payé en totalité", acompte: "Acompte", non_paye: "Non payé" };
const STATUTS:   Record<string, string> = { valide: "Validé", brouillon: "Brouillon", annule: "Annulé" };

const FIELD = "h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-700 focus:outline-none focus:border-emerald-600";

interface Props {
  filters:  VentesFilters;
  onChange: (f: VentesFilters) => void;
  total:    number;
  montant:  number | null;
}

export default function VentesFilterBar({ filters, onChange, total, montant }: Props) {
  const [vendeurs, setVendeurs] = useState<Record<string, string>>({});
  const [open,     setOpen]     = useState(false);
  const [custom,   setCustom]   = useState(false); // "Dates précises" chosen, even before a date is typed
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/api/admin/ventes/vendeurs")
      .then(res => res.ok ? res.json() : { items: [] })
      .then((data: { items?: { id: number | "site"; nom: string }[] }) =>
        setVendeurs(Object.fromEntries((data.items ?? []).map(v => [String(v.id), v.nom]))))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => { if (!panel.current?.contains(e.target as Node)) setOpen(false); };
    const onKey     = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const set = (patch: Partial<VentesFilters>) => onChange({ ...filters, ...patch });

  const preset = PERIODES.find(p => { const r = p.range(); return r.du === filters.du && r.au === filters.au; });
  const periode = custom ? "custom" : preset ? preset.key : filters.du || filters.au ? "custom" : "";

  function changePeriode(key: string) {
    setCustom(key === "custom");
    if (key === "custom") return; // keep the current dates as a starting point
    set(PERIODES.find(p => p.key === key)?.range() ?? { du: "", au: "" });
  }

  const selects = [
    { key: "vendeur",  label: "Vendeur",  all: "Tous les vendeurs",  options: vendeurs },
    { key: "paiement", label: "Paiement", all: "Tous les paiements", options: PAIEMENTS },
    { key: "statut",   label: "Statut",   all: "Tous les statuts",   options: STATUTS },
  ] as const;
  const active = selects.filter(s => filters[s.key] !== "");

  return (
    <div className="space-y-2.5">
      <div className="relative flex flex-wrap items-center gap-2" ref={panel}>
        <select aria-label="Période" value={periode} onChange={e => changePeriode(e.target.value)} className={FIELD}>
          <option value="">Toutes les dates</option>
          {PERIODES.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
          <option value="custom">Dates précises…</option>
        </select>

        <button type="button" aria-expanded={open} aria-controls="ventes-filtres" onClick={() => setOpen(o => !o)}
          className={`${FIELD} inline-flex items-center gap-2 font-semibold hover:bg-slate-50 ${open || active.length ? "border-emerald-700 text-emerald-800" : ""}`}>
          <SlidersHorizontal className="w-4 h-4" /> Filtres
          {active.length > 0 && (
            <span className="min-w-5 h-5 px-1.5 rounded-full bg-emerald-800 text-white text-xs font-bold inline-flex items-center justify-center">{active.length}</span>
          )}
        </button>

        {open && (
          <div id="ventes-filtres" className="absolute left-0 top-12 z-30 w-full sm:w-80 bg-white rounded-2xl border border-slate-200 shadow-xl p-4 space-y-3">
            {selects.map(s => (
              <label key={s.key} className="block text-xs font-semibold text-slate-500">
                {s.label}
                <select value={filters[s.key]} onChange={e => set({ [s.key]: e.target.value })} className={`${FIELD} mt-1 w-full font-normal`}>
                  <option value="">{s.all}</option>
                  {Object.entries(s.options).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
            ))}
          </div>
        )}
      </div>

      {periode === "custom" && (
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <label className="min-w-0 text-xs font-semibold text-slate-500">
            Du
            <input type="date" value={filters.du} max={filters.au || undefined} onChange={e => set({ du: e.target.value })} className={`${FIELD} mt-1 block w-full font-normal`} />
          </label>
          <label className="min-w-0 text-xs font-semibold text-slate-500">
            Au
            <input type="date" value={filters.au} min={filters.du || undefined} onChange={e => set({ au: e.target.value })} className={`${FIELD} mt-1 block w-full font-normal`} />
          </label>
        </div>
      )}

      {hasFilters(filters) && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
          {active.map(s => {
            const label = (s.options as Record<string, string>)[filters[s.key]] ?? s.label;
            return (
              <button key={s.key} type="button" aria-label={`Retirer le filtre ${label}`} onClick={() => set({ [s.key]: "" })}
                className="h-8 pl-3 pr-2 inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold hover:bg-emerald-100">
                {label} <X className="w-3.5 h-3.5" />
              </button>
            );
          })}
          {montant !== null && (
            <p role="status">
              <strong className="text-slate-900">{total}</strong> vente{total > 1 ? "s" : ""} ·{" "}
              <strong className="text-slate-900 tabular-nums">{formatPrice(montant)}</strong>
              {filters.statut === "" && filters.paiement === "" && <span className="text-slate-400"> (hors ventes annulées)</span>}
            </p>
          )}
          <button type="button" onClick={() => { setCustom(false); onChange(NO_FILTERS); }} className="h-8 px-2 font-semibold text-slate-500 underline underline-offset-2 hover:text-slate-800">
            Effacer
          </button>
        </div>
      )}
    </div>
  );
}
