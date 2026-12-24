"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import qrcode from "qrcode-generator";
import { ChevronLeft, Minus, Plus, Printer, X } from "lucide-react";
import RechercheProduit, { useStockBoutique } from "@/components/admin/RechercheProduit";
import { CARD, PRIMARY, SECONDARY } from "@/components/admin/ui";
import type { BoutiqueStockItem } from "@/lib/admin-db";
import { formatPrice } from "@/lib/utils";
import { articleKey } from "@/lib/vente-brouillon";
import { codeProduit } from "@/lib/ventes-regles";

interface Etiquette { produit: BoutiqueStockItem; nombre: number }

const MAX_PAR_PRODUIT = 100;
const STEP = "w-10 h-10 inline-flex items-center justify-center rounded-[10px] text-slate-700 hover:bg-slate-200 disabled:opacity-30 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600";

/** One path for all the dark squares: sharp at any print size. */
function QrCode({ text }: { text: string }) {
  const { path, size } = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    const count = qr.getModuleCount();
    let d = "";
    for (let y = 0; y < count; y++) for (let x = 0; x < count; x++) if (qr.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
    return { path: d, size: count };
  }, [text]);
  // A white margin of 4 squares is part of the code: readers need it
  return <svg viewBox={`-4 -4 ${size + 8} ${size + 8}`} shapeRendering="crispEdges" className="w-[22mm] h-[22mm] shrink-0" aria-hidden="true"><path d={path} fill="#000" /></svg>;
}

/** Labels to stick on the products, read by "Scanner" on the sale page. A4 sheet, 3 per row. */
export default function EtiquettesManager() {
  const { stock, state, load } = useStockBoutique();
  const [etiquettes, setEtiquettes] = useState<Etiquette[]>([]);
  const total = etiquettes.reduce((s, e) => s + e.nombre, 0);

  function add(produits: BoutiqueStockItem[]) {
    setEtiquettes(prev => {
      const known = new Set(prev.map(e => articleKey(e.produit)));
      // External products have no real stock to label
      return [...prev, ...produits.filter(p => !known.has(articleKey(p))).map(produit => ({
        produit, nombre: produit.externe ? 1 : Math.min(MAX_PAR_PRODUIT, Math.max(1, produit.quantite)),
      }))];
    });
  }
  const setNombre = (e: Etiquette, nombre: number) => setEtiquettes(prev => prev.map(x => x === e ? { ...x, nombre: Math.max(1, Math.min(MAX_PAR_PRODUIT, nombre || 1)) } : x));

  return (
    <div className="max-w-5xl">
      <style>{`@media print {
        body * { visibility: hidden !important; }
        #etiquettes, #etiquettes * { visibility: visible !important; }
        #etiquettes { position: absolute !important; left: 0; top: 0; width: 100%; padding: 0 !important; box-shadow: none !important; }
        .etiquettes-ecran { display: none !important; }
        main { padding: 0 !important; overflow: visible !important; }
        @page { size: A4 portrait; margin: 8mm; }
      }`}</style>

      <div className="etiquettes-ecran">
        <div data-page-header className="flex items-center gap-3">
          <Link href="/admin/stock-boutique" aria-label="Retour au stock" title="Retour au stock" className={`${SECONDARY} w-11 !px-0 shrink-0`}><ChevronLeft className="w-5 h-5" /></Link>
          <h1 className="flex-1 min-w-0 text-xl font-bold text-slate-900 leading-tight">Étiquettes à scanner</h1>
          <button type="button" onClick={() => window.print()} disabled={total === 0} className={PRIMARY}><Printer className="w-4 h-4" /> Imprimer{total > 0 && ` (${total})`}</button>
        </div>

        <section className={`${CARD} mt-3 sm:mt-5 p-4 sm:p-5`}>
          <RechercheProduit stock={stock} state={state} onRetry={load} onChoose={p => add([p])} />
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => add(stock)} disabled={stock.length === 0} className={SECONDARY}>Ajouter tout le stock</button>
            {etiquettes.length > 0 && <button type="button" onClick={() => setEtiquettes([])} className={SECONDARY}>Tout retirer</button>}
          </div>
          {etiquettes.length > 0 && (
            <ul className="mt-3 max-h-96 overflow-y-auto divide-y divide-slate-100 text-sm">
              {etiquettes.map(e => (
                <li key={articleKey(e.produit)} className="py-2.5 flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-slate-900 break-words leading-snug">{e.produit.nom}</p>
                    <p className="text-[13px] text-slate-600">{e.produit.reference}</p>
                  </div>
                  <div className="shrink-0 flex items-center rounded-[10px] bg-slate-200/70">
                    <button type="button" aria-label={`Une étiquette de moins, ${e.produit.nom}`} disabled={e.nombre <= 1} onClick={() => setNombre(e, e.nombre - 1)} className={STEP}><Minus className="w-3.5 h-3.5" /></button>
                    <input type="number" inputMode="numeric" min={1} max={MAX_PAR_PRODUIT} aria-label={`Nombre d'étiquettes, ${e.produit.nom}`} value={e.nombre} onFocus={ev => ev.target.select()} onChange={ev => setNombre(e, parseInt(ev.target.value, 10))}
                      className="w-10 h-10 bg-transparent text-center text-base font-semibold text-slate-900 tabular-nums rounded-[8px] focus:outline-none focus:ring-2 focus:ring-emerald-600 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" />
                    <button type="button" aria-label={`Une étiquette de plus, ${e.produit.nom}`} disabled={e.nombre >= MAX_PAR_PRODUIT} onClick={() => setNombre(e, e.nombre + 1)} className={STEP}><Plus className="w-3.5 h-3.5" /></button>
                  </div>
                  <button type="button" aria-label={`Retirer ${e.produit.nom}`} title="Retirer" onClick={() => setEtiquettes(prev => prev.filter(x => x !== e))} className={STEP}><X className="w-4 h-4" /></button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <p className="mt-4 mb-2 text-sm text-slate-600">{total > 0 ? "Aperçu de la feuille A4 :" : "Choisissez les produits à étiqueter. Une étiquette est proposée par article en stock."}</p>
      </div>

      {total > 0 && (
        <div id="etiquettes" className={`${CARD} p-3 overflow-x-auto`}>
          <div className="grid grid-cols-[repeat(3,64mm)]">
            {etiquettes.flatMap(e => Array.from({ length: e.nombre }, (_, i) => (
              <div key={`${articleKey(e.produit)}_${i}`} className="h-[30mm] p-[2mm] flex items-center gap-[1mm] border border-dashed border-slate-300 break-inside-avoid overflow-hidden bg-white text-black">
                <QrCode text={codeProduit(e.produit)} />
                <div className="min-w-0 text-[8.5pt] leading-tight">
                  <p className="font-semibold line-clamp-3 break-words">{e.produit.nom}</p>
                  <p className="mt-[1mm] text-[10pt] font-bold whitespace-nowrap">{formatPrice(e.produit.prix_unitaire)}</p>
                  <p className="text-[7pt] break-all">{e.produit.reference}</p>
                </div>
              </div>
            )))}
          </div>
        </div>
      )}
    </div>
  );
}
