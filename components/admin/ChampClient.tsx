"use client";

import { useRef, useState } from "react";
import { INPUT, LABEL } from "@/components/admin/ui";

export interface ClientConnu { id: number; nom: string; telephone: string | null }

/** Name of the client, with the saved clients that match it. */
export default function ChampClient({ id, value, onType, onChoose }: {
  id: string; value: string; onType: (nom: string) => void; onChoose: (client: ClientConnu) => void;
}) {
  const [suggestions, setSuggestions] = useState<ClientConnu[]>([]);
  const [open,        setOpen]        = useState(false);
  const lastSearch = useRef(0);

  async function type(nom: string) {
    const current = ++lastSearch.current;
    onType(nom);
    let list: ClientConnu[] = [];
    if (nom.trim().length >= 2) {
      try {
        const res = await fetch(`/api/admin/boutique-clients?q=${encodeURIComponent(nom)}&page=1`);
        list = ((await res.json()).data ?? []).slice(0, 6);
      } catch { /* no suggestion: the name can still be typed */ }
    }
    if (current !== lastSearch.current) return; // typed again, or chosen, since
    setSuggestions(list);
    setOpen(list.length > 0);
  }

  function choose(client: ClientConnu) {
    lastSearch.current++;
    onChoose(client);
    setSuggestions([]);
    setOpen(false);
  }

  return (
    <div className="relative" onKeyDown={e => { if (e.key === "Escape") setOpen(false); }}>
      <label htmlFor={id} className={LABEL}>Client</label>
      <input id={id} type="text" autoComplete="off" placeholder="Nom du client" value={value}
        onChange={e => type(e.target.value)}
        onFocus={() => setOpen(suggestions.length > 0)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        className={`${INPUT} font-semibold placeholder:font-normal`} />
      {open && (
        <div className="absolute left-0 right-0 top-full mt-1 z-10 max-h-72 overflow-y-auto p-1.5 bg-white rounded-[12px] shadow-xl ring-1 ring-slate-200">
          {suggestions.map(c => (
            // mousedown: the click would come after the field has lost the focus and closed the list
            <button key={c.id} type="button" onMouseDown={() => choose(c)} onClick={() => choose(c)}
              className="w-full px-3 py-2 rounded-[10px] text-left text-sm hover:bg-slate-100 focus:outline-none focus-visible:bg-slate-100 transition-colors">
              <span className="block font-semibold text-slate-900 break-words leading-snug">{c.nom}</span>
              {c.telephone && <span className="block text-[13px] text-slate-600">{c.telephone}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
