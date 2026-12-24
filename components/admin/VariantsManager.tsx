"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronDown, Loader2, Package, Plus, Trash2 } from "lucide-react";
import { sendJson } from "@/lib/send-json";
import { formatPrice } from "@/lib/utils";
import { Champ } from "@/components/admin/Champ";
import { Confirmation, Erreur } from "@/components/admin/Fenetre";
import { PhotoVariante } from "@/components/admin/PhotosProduit";
import { INPUT, PRIMARY, SECONDARY } from "@/components/admin/ui";
import { ecrireOptions, lireOptions, nomVariante } from "@/components/admin/variantes";

export interface Variant {
  id:             number;
  produit_id:     number;
  nom:            string;
  options:        Record<string, string>;
  prix:           number;
  remise:         number;
  stock:          number; // store room
  stock_boutique: number;
  reference_sku:  string | null;
  image_url:      string | null;
}

interface Draft { texte: string; prix: string; remise: string; stock: string; stock_boutique: string; photo: string }

const EMPTY: Draft = { texte: "", prix: "", remise: "", stock: "", stock_boutique: "", photo: "" };
const toDraft = (v: Variant): Draft => ({
  texte: ecrireOptions(v.options ?? {}), prix: String(v.prix ?? 0), remise: String(v.remise ?? 0),
  stock: String(v.stock ?? 0), stock_boutique: String(v.stock_boutique ?? 0), photo: v.image_url ?? "",
});

/** Fields of a variant. This is inside the product form: no <form> of its own, and Enter saves nothing. */
function Champs({ draft, onChange, onError }: { draft: Draft; onChange: (patch: Partial<Draft>) => void; onError: (message: string) => void }) {
  return (
    <div className="space-y-3" onKeyDown={e => { if (e.key === "Enter" && e.target instanceof HTMLInputElement) e.preventDefault(); }}>
      <div className="flex items-start gap-2">
        <PhotoVariante url={draft.photo} onChange={photo => onChange({ photo })} onError={onError} />
        <input aria-label="Options" value={draft.texte} onChange={e => onChange({ texte: e.target.value })} placeholder="Taille=M, Couleur=Rouge" className={`${INPUT} flex-1 min-w-0`} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        {([["prix", "Prix (FCFA)"], ["remise", "Remise (FCFA)"], ["stock", "Stock magasin"], ["stock_boutique", "Stock boutique"]] as const).map(([field, label]) => (
          <Champ key={field} label={label}>
            <input type="number" inputMode="numeric" min={0} value={draft[field]} onChange={e => onChange({ [field]: e.target.value })} placeholder="0" className={INPUT} />
          </Champ>
        ))}
      </div>
    </div>
  );
}

export default function VariantsManager({ productId, onCountChange }: { productId: number; onCountChange?: (count: number) => void }) {
  const [variants, setVariants] = useState<Variant[] | null>(null);
  const [openId,   setOpenId]   = useState<number | "new" | null>(null);
  const [draft,    setDraft]    = useState<Draft>(EMPTY);
  const [transfer, setTransfer] = useState("");
  const [busy,     setBusy]     = useState<"save" | "transfer" | null>(null);
  const [deleting, setDeleting] = useState<Variant | null>(null);
  const [message,  setMessage]  = useState("");
  const [error,    setError]    = useState("");
  const base = `/api/admin/products/${productId}/variants`;

  const load = useCallback(async () => {
    setError("");
    try {
      const res = await fetch(base, { cache: "no-store" });
      if (!res.ok) throw new Error();
      const data = await res.json();
      const list: Variant[] = Array.isArray(data) ? data : (data.variants ?? []);
      setVariants(list);
      onCountChange?.(list.length);
    } catch { setError("Les variantes n'ont pas pu être chargées."); }
  }, [base, onCountChange]);

  useEffect(() => { load(); }, [load]);

  function open(id: number | "new" | null, values: Draft = EMPTY) {
    setOpenId(id); setDraft(values); setTransfer(""); setError(""); setMessage("");
  }

  async function save(variant?: Variant) {
    if (busy) return;
    setBusy("save"); setError(""); setMessage("");
    const body = {
      ...variant,
      options: lireOptions(draft.texte), prix: Number(draft.prix) || 0, remise: Number(draft.remise) || 0,
      stock: Number(draft.stock) || 0, stock_boutique: Number(draft.stock_boutique) || 0, image_url: draft.photo || null,
      // Without any option typed, a variant keeps its name
      nom: draft.texte.trim() ? nomVariante(draft.texte) : variant?.nom || "Variante",
      reference_sku: variant?.reference_sku ?? null,
    };
    const { error: failure } = await sendJson(variant ? `${base}/${variant.id}` : base, variant ? "PUT" : "POST", body);
    if (failure) setError(failure);
    else {
      open(null);
      await load();
      setMessage("Variante enregistrée ✓");
    }
    setBusy(null);
  }

  async function moveToShop(variant: Variant) {
    const qty = Number(transfer);
    if (busy || !Number.isInteger(qty) || qty <= 0) return;
    setBusy("transfer"); setError(""); setMessage("");
    const { error: failure, data } = await sendJson(`${base}/${variant.id}/boutique-transfer`, "PATCH", { qty });
    if (failure) setError(failure);
    else {
      const stocks = { stock: Number(data.stock), stock_boutique: Number(data.stock_boutique) };
      setVariants(list => list?.map(v => v.id === variant.id ? { ...v, ...stocks } : v) ?? null);
      setDraft(d => ({ ...d, stock: String(stocks.stock), stock_boutique: String(stocks.stock_boutique) }));
      setTransfer("");
      setMessage(`${qty} envoyé${qty > 1 ? "s" : ""} en boutique ✓`);
    }
    setBusy(null);
  }

  const saveButton = (variant?: Variant) => (
    <button type="button" onClick={() => save(variant)} disabled={busy !== null} className={`${PRIMARY} flex-1`}>
      {busy === "save" && <Loader2 className="w-4 h-4 animate-spin" />} Enregistrer la variante
    </button>
  );

  if (!variants) return error
    ? <Erreur message={error} onRetry={load} />
    : <p className="flex items-center gap-2 text-sm text-slate-600"><Loader2 className="w-4 h-4 animate-spin" /> Chargement…</p>;

  return (
    <div className="space-y-2.5">
      {message && <p role="status" className="px-4 py-3 rounded-[10px] bg-emerald-100 text-emerald-800 text-sm font-semibold">{message}</p>}
      {error && <Erreur message={error} />}
      {variants.length === 0 && openId !== "new" && <p className="text-sm text-slate-600">Aucune variante : le prix et le stock du produit sont utilisés.</p>}

      {variants.map(v => {
        const isOpen = openId === v.id;
        const labels = Object.entries(v.options ?? {}).map(([k, value]) => `${k} ${value}`).join(" · ");
        return (
          <div key={v.id} className="rounded-[12px] bg-slate-50">
            <button type="button" aria-expanded={isOpen} onClick={() => isOpen ? open(null) : open(v.id, toDraft(v))}
              className="w-full flex items-center gap-3 p-3 text-left rounded-[12px] hover:bg-slate-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
              <span className="w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-[8px] bg-slate-200/70 text-slate-400 overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {v.image_url ? <img src={v.image_url} alt="" className="w-full h-full object-cover" /> : <Package className="w-5 h-5" />}
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-semibold text-slate-900 break-words">{labels || v.nom || "Variante"}</span>
                <span className="block text-xs text-slate-600">
                  {formatPrice(Number(v.prix))}{Number(v.remise) > 0 && ` · remise ${formatPrice(Number(v.remise))}`} · magasin {v.stock} · boutique {v.stock_boutique ?? 0}
                </span>
              </span>
              <ChevronDown className={`w-4 h-4 shrink-0 text-slate-500 transition-transform ${isOpen ? "rotate-180" : ""}`} />
            </button>

            {isOpen && (
              <div className="p-3 pt-1 space-y-3">
                <Champs draft={draft} onChange={patch => setDraft(d => ({ ...d, ...patch }))} onError={setError} />
                <Champ label="Envoyer du magasin à la boutique">
                  <span className="flex gap-2">
                    <input type="number" inputMode="numeric" min={1} value={transfer} onChange={e => setTransfer(e.target.value)} placeholder="Quantité" className={INPUT}
                      onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); moveToShop(v); } }} />
                    <button type="button" onClick={() => moveToShop(v)} disabled={busy !== null || !transfer} className={`${SECONDARY} shrink-0`}>
                      {busy === "transfer" && <Loader2 className="w-4 h-4 animate-spin" />} Envoyer
                    </button>
                  </span>
                </Champ>
                <div className="flex gap-2">
                  {saveButton(v)}
                  <button type="button" aria-label="Supprimer la variante" onClick={() => setDeleting(v)} disabled={busy !== null} className={`${SECONDARY} text-red-700`}><Trash2 className="w-4 h-4" /></button>
                </div>
              </div>
            )}
          </div>
        );
      })}

      {openId === "new" ? (
        <div className="p-3 rounded-[12px] bg-slate-50 space-y-3">
          <p className="text-sm font-bold text-slate-900">Nouvelle variante</p>
          <Champs draft={draft} onChange={patch => setDraft(d => ({ ...d, ...patch }))} onError={setError} />
          <div className="flex gap-2">
            {saveButton()}
            <button type="button" onClick={() => open(null)} disabled={busy !== null} className={SECONDARY}>Annuler</button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => open("new")} className={`${SECONDARY} w-full`}><Plus className="w-4 h-4" /> Ajouter une variante</button>
      )}

      {deleting && (
        <Confirmation title="Supprimer la variante" subtitle={ecrireOptions(deleting.options ?? {}) || deleting.nom} message="Elle ne pourra pas être récupérée." actionLabel="Supprimer" danger
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            const { error: failure } = await sendJson(`${base}/${deleting.id}`, "DELETE");
            if (failure) return failure;
            setDeleting(null); open(null);
            await load();
            return null;
          }} />
      )}
    </div>
  );
}
