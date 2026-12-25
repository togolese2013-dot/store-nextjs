"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check, Loader2, Lock, X } from "lucide-react";
import type { Cloture, ClotureMode, Montants } from "@/lib/clotures";
import { formatPrice } from "@/lib/utils";
import { MOBILE_CARDS } from "./mobileCards";

const MODES: { value: ClotureMode; label: string }[] = [
  { value: "especes",           label: "Espèces" },
  { value: "mix_by_yas",        label: "Mix by Yas" },
  { value: "moov_money",        label: "Moov Money" },
  { value: "virement_bancaire", label: "Virement bancaire" },
];

const total = (m: Montants) => MODES.reduce((sum, { value }) => sum + m[value], 0);

function Ecart({ value }: { value: number }) {
  if (Math.abs(value) < 0.01) return <span className="font-semibold text-emerald-600">Juste</span>;
  return (
    <span className="font-semibold text-red-600 tabular-nums whitespace-nowrap">
      {value > 0 ? "+" : "−"} {formatPrice(Math.abs(value))}
    </span>
  );
}

// ─── Closing form ─────────────────────────────────────────────────────────────

function ClotureModal({ attendu, previous, onClose, onSaved, onStale }: {
  attendu:  Montants;
  previous: Cloture | undefined;
  onClose:  () => void;
  onSaved:  () => void;
  onStale:  () => void; // the register moved: reload the expected amounts, keep what was typed
}) {
  const [saisie, setSaisie] = useState<Partial<Record<ClotureMode, string>>>({});
  const [motif,  setMotif]  = useState("");
  const [saving, setSaving] = useState(false);
  const [error,  setError]  = useState("");

  const counted  = (mode: ClotureMode) => saisie[mode]?.trim() ? Number(saisie[mode]) : null;
  const complete = MODES.every(m => counted(m.value) !== null);
  const hasEcart = MODES.some(m => counted(m.value) !== null && Math.abs(counted(m.value)! - attendu[m.value]) >= 0.01);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!complete) { setError("Saisissez les quatre montants. Mettez 0 si le compte est vide."); return; }
    if (hasEcart && !motif.trim()) { setError("Indiquez le motif de l'écart."); return; }
    setSaving(true); setError("");
    try {
      const compte = Object.fromEntries(MODES.map(m => [m.value, counted(m.value)]));
      const res = await fetch("/api/admin/finance/clotures", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ compte, attendu, motif: motif.trim() }),
      });
      if (res.ok) { onSaved(); return; }
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "Clôture non enregistrée. Réessayez.");
      if (res.status === 409) onStale();
    } catch {
      setError("Erreur réseau, réessayez.");
    }
    setSaving(false);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <form onSubmit={submit} role="dialog" aria-modal="true" aria-labelledby="cloture-title"
        className="bg-white rounded-[12px] shadow-xl w-full max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <div className="flex items-start justify-between px-5 py-4 border-b border-slate-100">
          <div>
            <h2 id="cloture-title" className="font-bold text-lg text-slate-900">Clôturer la caisse principale</h2>
            <p className="text-sm text-slate-500">Saisissez ce que vous avez réellement compté.</p>
          </div>
          <button type="button" aria-label="Fermer" onClick={onClose} className="p-2 rounded-[10px] hover:bg-slate-100 text-slate-500">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4">
          {MODES.map(m => {
            const value = counted(m.value);
            const last  = previous ? previous.compte[m.value] - previous.attendu[m.value] : 0;
            return (
              <div key={m.value} className="grid grid-cols-[minmax(0,1fr)_9rem] gap-x-4 gap-y-1 items-center">
                <label htmlFor={`compte-${m.value}`} className="text-sm font-semibold text-slate-800">{m.label}</label>
                <span className="text-sm text-right text-slate-500 tabular-nums">Attendu {formatPrice(attendu[m.value])}</span>
                <input id={`compte-${m.value}`} type="number" inputMode="numeric" min={0} step="any" placeholder="Montant compté"
                  value={saisie[m.value] ?? ""} onChange={e => setSaisie(s => ({ ...s, [m.value]: e.target.value }))}
                  className="h-11 min-w-0 px-3 rounded-[10px] border border-slate-200 text-sm focus:outline-none focus:border-emerald-600" />
                <span className="text-sm text-right">{value === null ? <span className="text-slate-300">—</span> : <Ecart value={value - attendu[m.value]} />}</span>
                {Math.abs(last) >= 0.01 && (
                  <p className="col-span-2 text-xs text-slate-500">Écart déjà constaté à la dernière clôture : <Ecart value={last} /></p>
                )}
              </div>
            );
          })}

          <div>
            <label htmlFor="cloture-motif" className="block text-sm font-semibold text-slate-800 mb-1">
              Motif {hasEcart ? <span className="text-red-600">(obligatoire)</span> : <span className="font-normal text-slate-500">(optionnel)</span>}
            </label>
            <textarea id="cloture-motif" rows={2} maxLength={500} value={motif} onChange={e => setMotif(e.target.value)}
              className="w-full px-3 py-2 rounded-[10px] border border-slate-200 text-sm focus:outline-none focus:border-emerald-600" />
          </div>

          <p className="text-xs text-slate-500">
            Pour un produit externe, la caisse ne compte que la marge. Si l&apos;argent du fournisseur est encore là, il apparaît comme un écart.
            La clôture ne modifie pas la caisse et ne pourra pas être changée.
          </p>

          {error && (
            <p role="alert" className="flex items-center gap-2 px-3 py-2.5 bg-red-50 border border-red-200 rounded-[10px] text-red-700 text-sm">
              <AlertTriangle className="w-4 h-4 shrink-0" /> {error}
            </p>
          )}
        </div>

        <div className="flex gap-2 px-5 pb-5">
          <button type="submit" disabled={saving}
            className="flex-1 h-11 inline-flex items-center justify-center gap-2 rounded-[10px] bg-emerald-800 hover:bg-emerald-700 text-white text-sm font-bold disabled:opacity-50">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Enregistrer
          </button>
          <button type="button" onClick={onClose} className="h-11 px-5 rounded-[10px] border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50">
            Annuler
          </button>
        </div>
      </form>
    </div>
  );
}

// ─── History ──────────────────────────────────────────────────────────────────

/** `openRequest`: increased by the parent to open the closing form from its own button. */
export default function ClotureCaisse({ canClose, openRequest = 0, onSaved }: { canClose: boolean; openRequest?: number; onSaved?: () => void }) {
  const [data,  setData]  = useState<{ attendu: Montants; clotures: Cloture[] } | null>(null);
  const [error, setError] = useState("");
  const [open,  setOpen]  = useState(false);

  const load = useCallback(async (): Promise<boolean> => {
    try {
      const res  = await fetch("/api/admin/finance/clotures");
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      setData(body); setError("");
      return true;
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Chargement impossible, réessayez.");
      return false;
    }
  }, []);

  // Always from fresh amounts: sales may have been recorded since the page was opened
  const openForm = useCallback(async () => { if (await load()) setOpen(true); }, [load]);

  useEffect(() => { if (openRequest > 0) openForm(); else load(); }, [openRequest, openForm, load]);

  if (error && !data) return <p role="alert" className="py-16 text-center text-sm text-red-600">{error}</p>;
  if (!data) return <p className="py-16 flex items-center justify-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" /> Chargement…</p>;

  return (
    <div className="space-y-4">
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {canClose && (
        <button type="button" onClick={openForm}
          className="w-full sm:w-auto h-11 px-5 inline-flex items-center justify-center gap-2 rounded-[10px] bg-emerald-800 hover:bg-emerald-700 text-white text-sm font-bold">
          <Lock className="w-4 h-4" /> Clôturer la caisse principale
        </button>
      )}

      <div className="bg-white rounded-[12px] shadow-sm overflow-hidden">
        {data.clotures.length === 0 ? (
          <p className="py-16 text-center text-sm text-slate-500">Aucune clôture enregistrée.</p>
        ) : (
          <table className={`${MOBILE_CARDS} w-full text-sm`}>
            <thead className="bg-slate-200/70 text-[13px] font-semibold text-slate-700">
              <tr>
                <th className="text-left px-5 py-3.5">Date</th>
                {MODES.map(m => <th key={m.value} className="text-right px-5 py-3.5">{m.label}</th>)}
                <th className="text-right px-5 py-3.5">Écart total</th>
                <th className="text-left px-5 py-3.5">Motif</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.clotures.map(c => (
                <tr key={c.id}>
                  <td data-primary className="px-5 py-4">
                    <span className="block font-semibold text-slate-800">
                      {new Date(c.created_at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}
                    </span>
                    <span className="block text-xs text-slate-500">{c.admin_nom}</span>
                    {c.modifiee && (
                      <span className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
                        <AlertTriangle className="w-3 h-3" /> Caisse modifiée depuis
                      </span>
                    )}
                  </td>
                  {MODES.map(m => (
                    <td key={m.value} data-label={m.label} className="px-5 py-4 text-right">
                      <span className="block tabular-nums whitespace-nowrap">{formatPrice(c.compte[m.value])}</span>
                      <span className="block text-xs"><Ecart value={c.compte[m.value] - c.attendu[m.value]} /></span>
                    </td>
                  ))}
                  <td data-label="Écart total" className="px-5 py-4 text-right"><Ecart value={total(c.compte) - total(c.attendu)} /></td>
                  <td data-label="Motif" className="px-5 py-4 text-slate-600 break-words"><span>{c.motif ?? "—"}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {open && (
        <ClotureModal
          attendu={data.attendu}
          previous={data.clotures[0]}
          onClose={() => setOpen(false)}
          onSaved={() => { setOpen(false); load(); onSaved?.(); }}
          onStale={load}
        />
      )}
    </div>
  );
}
