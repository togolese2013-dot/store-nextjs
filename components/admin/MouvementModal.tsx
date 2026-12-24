"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { sendJson } from "@/lib/send-json";
import { Champ } from "@/components/admin/Champ";
import ChoixProduit, { type ChoixOption } from "@/components/admin/ChoixProduit";
import Fenetre, { Boutons, Erreur } from "@/components/admin/Fenetre";
import { ICON_BUTTON } from "@/components/admin/RowMenu";
import { AREA, INPUT, SECONDARY, choice } from "@/components/admin/ui";

interface ProduitStock { produit_id: number; nom: string; reference: string; stock: number; variant_id?: number; variant_nom?: string }
interface Option extends ChoixOption { produit: ProduitStock }
interface Ligne  { key: number; produit: ProduitStock | null; search: string; qty: string }

// The API only takes quantities above zero: an adjustment can raise the stock, not lower it
const TYPES = [
  { value: "entree",     label: "Entrée",     icon: ArrowDownLeft,     help: "Ajoute au stock du magasin : livraison ou réapprovisionnement." },
  { value: "sortie",     label: "Sortie",     icon: ArrowUpRight,      help: "Retire du magasin et envoie dans le stock de la boutique." },
  { value: "ajustement", label: "Ajustement", icon: SlidersHorizontal, help: "Ajoute les unités en plus trouvées à l'inventaire. Pour baisser le stock, modifiez-le sur le produit." },
] as const;

let lastKey = 0;
const nouvelleLigne = (): Ligne => ({ key: ++lastKey, produit: null, search: "", qty: "" });

export default function MouvementModal({ onClose, onSaved }: { onClose: () => void; onSaved: (message: string) => void }) {
  const [options, setOptions] = useState<Option[] | null>(null);
  const [failed,  setFailed]  = useState(false);
  const [type,    setType]    = useState<typeof TYPES[number]["value"]>("entree");
  const [ref,     setRef]     = useState("");
  const [note,    setNote]    = useState("");
  const [lignes,  setLignes]  = useState<Ligne[]>(() => [nouvelleLigne()]);
  const [saving,  setSaving]  = useState(false);
  const [error,   setError]   = useState("");

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const res = await fetch("/api/admin/stock/produits");
      if (!res.ok) throw new Error();
      const data: { produits?: ProduitStock[] } = await res.json();
      setOptions((data.produits ?? []).map(p => ({ key: `${p.produit_id}_${p.variant_id ?? 0}`, nom: p.nom, reference: p.reference ?? "", detail: `${p.stock} en stock`, produit: p })));
    } catch { setFailed(true); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const update = (key: number, patch: Partial<Ligne>) => setLignes(list => list.map(l => l.key === key ? { ...l, ...patch } : l));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const wrong = lignes.findIndex(l => !l.produit || !Number.isInteger(Number(l.qty)) || Number(l.qty) <= 0);
    if (wrong >= 0) {
      const what = lignes[wrong].produit ? "Indiquez une quantité entière, au-dessus de 0" : "Choisissez un produit dans la liste";
      setError(`${what}${lignes.length > 1 ? ` (ligne ${wrong + 1})` : ""}.`);
      return;
    }
    setSaving(true); setError("");
    let pending = false, done = 0;
    for (const l of lignes) {
      const { error: failure, data } = await sendJson(`/api/admin/stock/${type}`, "POST", {
        produit_id: l.produit!.produit_id,
        quantite:   Number(l.qty),
        ...(l.produit!.variant_id ? { variant_id: l.produit!.variant_id } : {}),
        ...(ref.trim()  ? { reference: ref.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(type === "ajustement" ? { motif: note.trim() || "Ajustement inventaire" } : {}),
      });
      if (failure) {
        // The saved lines leave the window: sending again must not count them twice
        setLignes(lignes.slice(done));
        setError(`${done > 0 ? `${done} enregistré${done > 1 ? "s" : ""}, puis : ` : ""}${failure}`);
        setSaving(false);
        return;
      }
      pending ||= data.pending === true;
      done++;
    }
    onSaved(pending ? "Envoyé : en attente d'approbation" : done > 1 ? `${done} mouvements enregistrés ✓` : "Mouvement enregistré ✓");
  }

  return (
    <Fenetre title="Mouvement de stock" wide stay busy={saving} onClose={onClose}>
      <form onSubmit={submit} className="space-y-5">
        <div>
          <div role="group" aria-label="Type de mouvement" className="grid grid-cols-3 gap-2">
            {TYPES.map(t => (
              <button key={t.value} type="button" aria-pressed={type === t.value} onClick={() => setType(t.value)} className={`${choice(type === t.value)} max-sm:px-2`}>
                <t.icon className="w-4 h-4 max-sm:hidden" /> {t.label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-sm text-slate-600">{TYPES.find(t => t.value === type)?.help}</p>
        </div>

        {failed ? <Erreur message="Les produits n'ont pas pu être chargés." onRetry={load} /> : (
          <div className="space-y-2">
            {lignes.map((l, i) => (
              <div key={l.key} className="p-3 rounded-[12px] bg-slate-50 grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_110px_auto] gap-2 items-start">
                <div className="max-sm:col-span-2 min-w-0">
                  {l.produit ? (
                    <div className="min-h-11 flex items-center justify-between gap-3 px-3.5 py-1.5 rounded-[10px] bg-emerald-100">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 break-words leading-snug">{l.produit.nom}</p>
                        <p className="text-xs text-slate-700">{l.produit.stock} en stock</p>
                      </div>
                      <button type="button" onClick={() => update(l.key, { produit: null, search: "" })} className="shrink-0 text-sm font-semibold text-emerald-800 underline underline-offset-2">Changer</button>
                    </div>
                  ) : (
                    <ChoixProduit options={options ?? []} loading={options === null} value={l.search} onText={search => update(l.key, { search })} onChoose={o => update(l.key, { produit: o.produit })} />
                  )}
                </div>
                <input type="number" inputMode="numeric" min={1} step={1} aria-label={`Quantité, ligne ${i + 1}`} placeholder="Quantité" value={l.qty} onChange={e => update(l.key, { qty: e.target.value })} className={INPUT} />
                <button type="button" aria-label={`Retirer la ligne ${i + 1}`} disabled={lignes.length === 1} onClick={() => setLignes(list => list.filter(x => x.key !== l.key))} className={`${ICON_BUTTON} h-11 disabled:opacity-30`}><Trash2 className="w-4 h-4" /></button>
              </div>
            ))}
            <button type="button" onClick={() => setLignes(list => [...list, nouvelleLigne()])} className={`${SECONDARY} w-full`}><Plus className="w-4 h-4" /> Ajouter un produit</button>
          </div>
        )}

        <Champ label="Référence" detail="facultatif">
          <input value={ref} onChange={e => setRef(e.target.value)} placeholder="Bon de livraison…" className={INPUT} />
        </Champ>
        <Champ label={type === "ajustement" ? "Motif" : "Note"} detail="facultatif">
          <textarea value={note} rows={2} onChange={e => setNote(e.target.value)} placeholder={type === "ajustement" ? "Inventaire du 14 avril" : ""} className={AREA} />
        </Champ>

        {error && <Erreur message={error} />}
        <Boutons label="Enregistrer" saving={saving} disabled={options === null} closeLabel="Annuler" onClose={onClose} />
      </form>
    </Fenetre>
  );
}
