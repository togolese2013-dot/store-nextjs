"use client";

import { useRef, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { INPUT } from "@/components/admin/ui";

export interface ChoixOption { key: string; nom: string; reference: string; detail?: string }

const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const MAX = 30;

/** Product field of a window: the list opens below it, inside the window, so that nothing is cut off. */
export default function ChoixProduit<T extends ChoixOption>({ options, loading = false, value, placeholder = "Nom ou référence", onText, onChoose }: {
  options:      T[];
  loading?:     boolean;
  value:        string;
  placeholder?: string;
  onText:       (text: string) => void;
  onChoose:     (option: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const query   = normalize(value.trim());
  const matches = options.filter(o => normalize(o.nom).includes(query) || normalize(o.reference ?? "").includes(query)).slice(0, MAX);

  function choose(option: T) { onChoose(option); setOpen(false); }

  return (
    <div ref={box} onBlur={e => { if (!box.current?.contains(e.relatedTarget as Node)) setOpen(false); }}
      onKeyDown={e => {
        if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); }
        // Enter chooses the only match, and never sends the form from here
        if (e.key === "Enter" && e.target instanceof HTMLInputElement) { e.preventDefault(); if (query && matches.length === 1) choose(matches[0]); }
      }}>
      <div className="relative">
        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 pointer-events-none" />
        <input type="text" aria-label="Produit" autoComplete="off" value={value} placeholder={loading ? "Chargement…" : placeholder}
          onChange={e => { onText(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} className={`${INPUT} pl-10`} />
        {loading && <Loader2 className="absolute right-3.5 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin text-slate-500" />}
      </div>
      {open && !loading && (matches.length > 0 || query) && (
        <div className="mt-1.5 max-h-52 overflow-y-auto rounded-[10px] bg-white shadow-md">
          {matches.length === 0 ? <p className="p-3 text-sm text-slate-600">Aucun produit à ce nom.</p> : matches.map(o => (
            // Safari gives no focus to a clicked button: the field would close the list before the click
            <button key={o.key} type="button" onMouseDown={e => e.preventDefault()} onClick={() => choose(o)}
              className="w-full flex items-center justify-between gap-3 px-3 py-2.5 text-left text-sm hover:bg-emerald-100 focus:outline-none focus-visible:bg-emerald-100">
              <span className="min-w-0"><span className="block font-semibold text-slate-900 break-words leading-snug">{o.nom}</span><span className="text-xs text-slate-600">{o.reference}</span></span>
              {o.detail && <span className="shrink-0 text-xs font-semibold text-slate-700 tabular-nums">{o.detail}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
