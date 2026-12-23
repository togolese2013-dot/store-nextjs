"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, SlidersHorizontal, X } from "lucide-react";

// Lomé is on UTC all year, like the server dates
const isoDay = (offset = 0) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);

const PERIODES = [
  { key: "today", label: "Aujourd'hui", range: () => ({ du: isoDay(),                     au: isoDay() }) },
  { key: "week",  label: "7 jours",     range: () => ({ du: isoDay(-6),                   au: isoDay() }) },
  { key: "month", label: "Ce mois",     range: () => ({ du: `${isoDay().slice(0, 7)}-01`, au: isoDay() }) },
];

// Exact radii: the theme makes the named ones (rounded-lg, rounded-xl…) much rounder
export const CONTROL = "h-10 px-3.5 rounded-[10px] text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600";
export const FIELD   = `${CONTROL} bg-slate-200/70 text-slate-700 hover:bg-slate-200`;

/** Native list with its own arrow: the browser's one sticks to the right edge. */
export function Select({ className = "", ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={`relative inline-block ${className}`}>
      <select {...props} className={`${FIELD} w-full appearance-none pr-9 font-normal`} />
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
    </span>
  );
}

export interface FilterSelect<K extends string> {
  key:     K;
  label:   string;
  all:     string; // wording of "no filter"
  options: Record<string, string>;
}

interface Props<K extends string> {
  id:       string;
  filters:  Record<K | "du" | "au", string>;
  selects:  FilterSelect<K>[];
  onChange: (patch: Partial<Record<K | "du" | "au", string>>) => void;
  onClear:  () => void;
  canClear: boolean;
  /** Number and amount of the rows found */
  summary?: React.ReactNode;
}

/** Period, other filters in a panel, then a line with the active ones and the result. */
export default function FilterBar<K extends string>({ id, filters, selects, onChange, onClear, canClear, summary }: Props<K>) {
  const [open,   setOpen]   = useState(false);
  const [custom, setCustom] = useState(false); // "Dates précises" chosen, even before a date is typed
  const panel = useRef<HTMLDivElement>(null);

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

  const preset = PERIODES.find(p => { const r = p.range(); return r.du === filters.du && r.au === filters.au; });
  const periode = custom ? "custom" : preset ? preset.key : filters.du || filters.au ? "custom" : "";

  function changePeriode(key: string) {
    setCustom(key === "custom");
    if (key === "custom") return; // keep the current dates as a starting point
    onChange((PERIODES.find(p => p.key === key)?.range() ?? { du: "", au: "" }) as Partial<Record<K | "du" | "au", string>>);
  }

  const patchKey = (key: K | "du" | "au", value: string) => onChange({ [key]: value } as Partial<Record<K | "du" | "au", string>>);
  const active = selects.filter(s => filters[s.key] !== "");

  return (
    <div className="space-y-2.5">
      <div className="relative flex flex-wrap items-center gap-2" ref={panel}>
        <Select aria-label="Période" value={periode} onChange={e => changePeriode(e.target.value)}>
          <option value="">Toutes les dates</option>
          {PERIODES.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
          <option value="custom">Dates précises…</option>
        </Select>

        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(o => !o)}
          className={`${active.length ? `${CONTROL} bg-emerald-100 text-emerald-800 hover:bg-emerald-200/70` : FIELD} inline-flex items-center gap-2 font-semibold`}>
          <SlidersHorizontal className="w-4 h-4" /> Filtres
          {active.length > 0 && (
            <span className="min-w-5 h-5 px-1.5 rounded-[10px] bg-emerald-800 text-white text-xs font-bold inline-flex items-center justify-center">{active.length}</span>
          )}
        </button>

        {open && (
          <div id={id} className="absolute left-0 top-12 z-30 w-full sm:w-80 bg-white rounded-[12px] shadow-xl p-4 space-y-3">
            {selects.map(s => (
              <label key={s.key} className="block text-xs font-semibold text-slate-500">
                {s.label}
                <Select value={filters[s.key]} onChange={e => patchKey(s.key, e.target.value)} className="mt-1 w-full">
                  <option value="">{s.all}</option>
                  {Object.entries(s.options).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select>
              </label>
            ))}
          </div>
        )}
      </div>

      {periode === "custom" && (
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <label className="min-w-0 text-xs font-semibold text-slate-500">
            Du
            <input type="date" value={filters.du} max={filters.au || undefined} onChange={e => patchKey("du", e.target.value)} className={`${FIELD} mt-1 block w-full font-normal`} />
          </label>
          <label className="min-w-0 text-xs font-semibold text-slate-500">
            Au
            <input type="date" value={filters.au} min={filters.du || undefined} onChange={e => patchKey("au", e.target.value)} className={`${FIELD} mt-1 block w-full font-normal`} />
          </label>
        </div>
      )}

      {(canClear || summary) && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
          {active.map(s => {
            const label = s.options[filters[s.key]] ?? s.label;
            return (
              <button key={s.key} type="button" aria-label={`Retirer le filtre ${label}`} onClick={() => patchKey(s.key, "")}
                className="h-8 pl-3 pr-2 inline-flex items-center gap-1 rounded-[8px] bg-slate-200/70 text-slate-700 text-xs font-semibold hover:bg-slate-200">
                {label} <X className="w-3.5 h-3.5" />
              </button>
            );
          })}
          {summary}
          {canClear && (
            <button type="button" onClick={() => { setCustom(false); onClear(); }} className="h-8 px-2 font-semibold text-slate-500 underline underline-offset-2 hover:text-slate-800">
              Effacer
            </button>
          )}
        </div>
      )}
    </div>
  );
}
