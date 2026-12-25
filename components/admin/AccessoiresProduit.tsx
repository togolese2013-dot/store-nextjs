"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import type { ProduitSimple } from "@/lib/accessoires";
import ChoixProduit, { type ChoixOption } from "@/components/admin/ChoixProduit";
import { Erreur } from "@/components/admin/Fenetre";

type Option = ChoixOption & { id: number };

/** Accessories of a product. They are saved with the rest of the form; `value` stays null until changed. */
export default function AccessoiresProduit({ productId, value, onChange }: {
  productId?: number; value: ProduitSimple[] | null; onChange: (items: ProduitSimple[]) => void;
}) {
  const [produits, setProduits] = useState<ProduitSimple[] | null>(null);
  const [saved,    setSaved]    = useState<ProduitSimple[]>([]);
  const [text,     setText]     = useState("");
  const [failed,   setFailed]   = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const [all, chosen] = await Promise.all(["produits", productId].map(async part => {
        if (!part) return { items: [] };
        const res = await fetch(`/api/admin/accessoires/${part}`, { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        return res.json() as Promise<{ items: ProduitSimple[] }>;
      }));
      setSaved(chosen.items); setProduits(all.items);
    } catch { setFailed(true); }
  }, [productId]);
  useEffect(() => { load(); }, [load]);

  const items   = value ?? saved;
  const options = useMemo(
    () => (produits ?? []).filter(p => p.id !== productId && !items.some(i => i.id === p.id)).map((p): Option => ({ ...p, key: String(p.id) })),
    [produits, productId, items]
  );

  if (failed) return <Erreur message="Les accessoires n'ont pas pu être chargés." onRetry={load} />;
  return (
    <div className="space-y-3">
      <ChoixProduit options={options} loading={!produits} value={text} placeholder="Ajouter un accessoire" onText={setText}
        onChoose={p => { onChange([...items, { id: p.id, nom: p.nom, reference: p.reference }]); setText(""); }} />
      {items.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {items.map(a => (
            <li key={a.id} className="max-w-full inline-flex items-center gap-1 pl-3 rounded-[10px] bg-emerald-100 text-sm font-semibold text-emerald-800">
              <span className="min-w-0 py-1.5 break-words">{a.nom}</span>
              <button type="button" aria-label={`Retirer ${a.nom}`} title="Retirer" onClick={() => onChange(items.filter(i => i.id !== a.id))}
                className="w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-[10px] hover:bg-emerald-200 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"><X className="w-4 h-4" /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
