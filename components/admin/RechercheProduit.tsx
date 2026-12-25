"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, PenLine, Search } from "lucide-react";
import type { BoutiqueStockItem } from "@/lib/admin-db";
import { formatPrice } from "@/lib/utils";
import { garderStock, lireStock } from "@/lib/page-hors-ligne";
import { articleKey, trouverProduit } from "@/lib/vente-brouillon";
import { suivreEnvois } from "@/lib/ventes-hors-ligne";
import { AMBER, GREEN, Tag } from "@/components/admin/VentesTable";
import { INPUT } from "@/components/admin/ui";
import PrixPromo from "@/components/admin/PrixPromo";
import { prixVente } from "@/lib/ventes-regles";

export type StockState = "loading" | "ready" | "failed";

const PAGE = 500; // most rows the API returns at once
const WAIT_MS = 15_000;

/**
 * Products that can be sold now, or the whole catalogue with those that are sold out.
 * `horsLigne`: the list is kept on this device, and used when there is no internet.
 */
export function useStockBoutique({ epuises = false, horsLigne = false } = {}) {
  const [stock, setStock] = useState<BoutiqueStockItem[]>([]);
  const [state, setState] = useState<StockState>("loading");
  const [stockDu, setStockDu] = useState<string | null>(null); // date of the kept list, null when it is today's

  /** Resolves to the products, or null when they could not be loaded */
  const load = useCallback(async (): Promise<BoutiqueStockItem[] | null> => {
    setState("loading");
    try {
      const items: BoutiqueStockItem[] = [];
      for (let total = 1; items.length < total;) {
        const res = await fetch(`/api/admin/stock-boutique?limit=${PAGE}&offset=${items.length}&filter=${epuises ? "all" : "disponible"}`,
          horsLigne ? { signal: AbortSignal.timeout(WAIT_MS) } : undefined);
        if ([502, 503, 504].includes(res.status)) throw new Error("unreachable");
        if (!res.ok) { setState("failed"); return null; }
        const page = await res.json();
        if (!page.items?.length) break;
        items.push(...page.items);
        total = page.total;
      }
      setStock(items); setStockDu(null);
      setState("ready");
      if (horsLigne) garderStock(items).catch(() => { /* no room left: only the offline list is missing */ });
      return items;
    } catch {
      const kept = horsLigne ? await lireStock() : null;
      if (!kept) { setState("failed"); return null; }
      setStock(kept.items); setStockDu(kept.date);
      setState("ready");
      return kept.items;
    }
  }, [epuises, horsLigne]);
  useEffect(() => { load(); }, [load]);

  // The internet is back: today's list replaces the kept one
  useEffect(() => {
    if (!stockDu) return;
    window.addEventListener("online", load);
    const unsubscribe = suivreEnvois(() => load());
    return () => { window.removeEventListener("online", load); unsubscribe(); };
  }, [stockDu, load]);

  return { stock, setStock, state, stockDu, load };
}

const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Search field with the list of the products. */
export default function RechercheProduit({ stock, state, onRetry, onChoose, onHorsStock }: {
  stock: BoutiqueStockItem[]; state: StockState; onRetry: () => void; onChoose: (p: BoutiqueStockItem) => void;
  /** Proforma only: sold out products can be chosen, and the typed name added as it is */
  onHorsStock?: (nom: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [open,   setOpen]   = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const closeOutside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);

  const query    = normalize(search.trim());
  const products = query ? stock.filter(p => normalize(p.nom).includes(query) || normalize(p.reference).includes(query)) : stock;

  function choose(p: BoutiqueStockItem) {
    onChoose(p);
    setSearch(""); setOpen(false);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); }
    if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    // Barcode readers plugged into a computer type the code, then press Enter
    const exact = trouverProduit(stock, search) ?? (query && products.length === 1 ? products[0] : null);
    if (exact) choose(exact);
  }

  return (
    <>
      <div ref={box} className="relative" onKeyDown={onKeyDown}>
        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 pointer-events-none" />
        <input type="text" aria-label="Ajouter un produit" autoComplete="off"
          placeholder={state === "loading" ? "Chargement du stock…" : "Ajouter un produit"}
          value={search} disabled={state !== "ready"}
          onChange={e => { setSearch(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
          className={`${INPUT} pl-10`} />
        {state === "loading" && <Loader2 className="absolute right-3.5 top-3.5 w-4 h-4 animate-spin text-slate-500" />}
        {open && state === "ready" && (
          <div className="absolute left-0 right-0 top-full mt-1 z-10 max-h-72 overflow-y-auto p-1.5 bg-white rounded-[12px] shadow-xl ring-1 ring-slate-200">
            {products.length === 0 && !onHorsStock && <p className="px-3 py-3 text-sm text-slate-600">Aucun produit en stock ne correspond.</p>}
            {products.map(p => (
              <button key={articleKey(p)} type="button" disabled={p.quantite <= 0 && !onHorsStock} onClick={() => choose(p)}
                className="w-full px-3 py-2.5 flex items-start justify-between gap-3 rounded-[10px] text-left text-sm hover:bg-slate-100 focus:outline-none focus-visible:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
                <span className="min-w-0">
                  <span className="block font-semibold text-slate-900 break-words leading-snug">{p.nom}</span>
                  <span className="block mt-0.5 text-[13px] text-slate-600 break-words">{(p.pack ? [p.variant_nom] : [p.variant_nom, p.reference]).filter(Boolean).join(" · ")}</span>
                  {p.pack && <Tag label="Pack" color={GREEN} />}
                  {p.entrepot_nom && <Tag label={`Ext. ${p.entrepot_nom}`} color={AMBER} />}
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-semibold text-slate-900 tabular-nums max-sm:[&_s]:block"><PrixPromo prix={prixVente(p)} normal={p.prix_unitaire} /></span>
                  <span className={`block mt-0.5 text-[13px] ${p.quantite <= 0 ? "text-red-700" : p.quantite <= 3 ? "text-amber-800" : "text-slate-600"}`}>
                    {p.quantite <= 0 ? "Épuisé" : p.externe ? "Disponible" : p.pack ? `${p.quantite} disponible${p.quantite > 1 ? "s" : ""}` : `${p.quantite} en stock`}
                  </span>
                </span>
              </button>
            ))}
            {onHorsStock && query && (
              <button type="button" onClick={() => { onHorsStock(search.trim()); setSearch(""); setOpen(false); }}
                className="w-full px-3 py-2.5 flex items-start gap-2.5 rounded-[10px] text-left text-sm font-semibold text-emerald-800 hover:bg-emerald-50 focus:outline-none focus-visible:bg-emerald-50 transition-colors">
                <PenLine className="w-4 h-4 mt-0.5 shrink-0" /> <span className="min-w-0 break-words">Ajouter « {search.trim()} » hors stock</span>
              </button>
            )}
          </div>
        )}
      </div>
      {state === "failed" && (
        <p role="alert" className="mt-3 flex items-center justify-between gap-3 px-3 py-2 bg-red-100 rounded-[10px] text-red-800 text-sm">
          Le stock n&apos;a pas pu être chargé.
          <button type="button" onClick={onRetry} className="py-1 font-semibold underline">Réessayer</button>
        </p>
      )}
    </>
  );
}
