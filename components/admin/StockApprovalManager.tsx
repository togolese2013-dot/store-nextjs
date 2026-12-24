"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, ShieldCheck, X } from "lucide-react";
import { moment } from "@/lib/moment";
import { sendJson } from "@/lib/send-json";
import { Chargement, Confirmation, Erreur, Flash } from "@/components/admin/Fenetre";
import { quantiteMouvement, typeMouvement } from "@/components/admin/MouvementsTable";
import PageHeader from "@/components/admin/PageHeader";
import { MOBILE_CARDS } from "@/components/admin/mobileCards";
import { GREEN, RED, Tag } from "@/components/admin/VentesTable";
import { CARD, EMPTY, PRIMARY, ROW_CARDS, SECONDARY, TABLE_BOX, TD, TH, TH_END, THEAD } from "@/components/admin/ui";

interface Pending { id: number; nom_produit: string | null; type: string; quantite: number; reference: string | null; note: string | null; user_id: number | null; created_at: string }
export interface Decision { id: number; nom_produit: string | null; type: string; quantite: number; status: string; action_by: string | null; date: string }

export default function StockApprovalManager({ history }: { history: Decision[] | null }) {
  const router = useRouter();
  const [items,     setItems]     = useState<Pending[] | null>(null);
  const [failed,    setFailed]    = useState("");
  const [busy,      setBusy]      = useState<number | null>(null);
  const [rejecting, setRejecting] = useState<Pending | null>(null);
  const [error,     setError]     = useState("");
  const [flash,     setFlash]     = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(async () => {
    setFailed("");
    try {
      const res  = await fetch("/api/admin/stock/pending");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setFailed(data.error ?? "Les demandes n'ont pas pu être chargées."); return; }
      setItems(data.items ?? []);
    } catch { setFailed("Les demandes n'ont pas pu être chargées."); }
  }, []);
  useEffect(() => { load(); }, [load]);

  /** Returns the error to show, or null once done */
  async function decide(item: Pending, decision: "approve" | "reject") {
    const { error: failure } = await sendJson(`/api/admin/stock/pending/${item.id}/approve`, "POST", { decision });
    if (failure) return failure;
    setItems(list => list?.filter(i => i.id !== item.id) ?? null);
    setFlash(decision === "approve" ? "Mouvement approuvé ✓" : "Mouvement rejeté ✓");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setFlash(""), 3500);
    router.refresh(); // the history comes with the page
    return null;
  }

  async function approve(item: Pending) {
    if (busy !== null) return;
    setBusy(item.id); setError("");
    const failure = await decide(item, "approve");
    if (failure) setError(`${item.nom_produit ?? "Produit"} : ${failure}`);
    setBusy(null);
  }

  return (
    <div className="space-y-5">
      <Flash message={flash} />
      <PageHeader title="Approbations" subtitle="Mouvements de stock saisis par l'équipe" />
      {error && <Erreur message={error} />}

      {failed ? <Erreur message={failed} onRetry={load} /> : !items ? <Chargement /> : items.length === 0 ? (
        <div className={EMPTY}><ShieldCheck className="w-10 h-10 opacity-30" /><p className="font-semibold">Aucune demande en attente</p></div>
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-2 sm:gap-3">
          {items.map(item => {
            const when = moment(item.created_at), q = quantiteMouvement(item.type, Number(item.quantite));
            return (
              <div key={item.id} className={`min-w-0 ${CARD} p-3.5 flex flex-col`}>
                <div className="flex items-center justify-between gap-2 text-xs text-slate-600"><span>{when.jour} {when.heure}</span><Tag {...typeMouvement(item.type)} /></div>
                <div className="mt-2 flex items-baseline justify-between gap-3">
                  <p className="min-w-0 font-semibold text-slate-900 break-words leading-snug">{item.nom_produit ?? "Produit"}</p>
                  <p className={`shrink-0 text-lg font-bold tabular-nums ${q.color}`}>{q.label}</p>
                </div>
                <p className="mt-0.5 mb-3 text-xs text-slate-600 break-words">{[item.reference, item.note, item.user_id ? `Demandeur n° ${item.user_id}` : ""].filter(Boolean).join(" · ")}</p>
                <div className="mt-auto flex gap-2">
                  <button type="button" onClick={() => approve(item)} disabled={busy !== null} className={`${PRIMARY} flex-1`}>{busy === item.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Approuver</button>
                  <button type="button" onClick={() => setRejecting(item)} disabled={busy !== null} className={SECONDARY}><X className="w-4 h-4" /> Rejeter</button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <section className="space-y-2.5">
        <h2 className="text-base font-bold text-slate-900">Dernières décisions</h2>
        {!history ? <Erreur message="L'historique n'a pas pu être chargé." /> : history.length === 0 ? <p className={`${CARD} p-4 text-sm text-slate-600`}>Aucune décision pour le moment.</p> : (
          <div className={TABLE_BOX}>
            <table className={`${MOBILE_CARDS} ${ROW_CARDS} w-full text-sm`}>
              <thead className={THEAD}>
                <tr>
                  <th scope="col" className={TH}>Produit</th><th scope="col" className={TH}>Type</th><th scope="col" className={TH_END}>Quantité</th>
                  <th scope="col" className={TH}>Décision</th><th scope="col" className={TH}>Par</th><th scope="col" className={TH}>Date</th>
                </tr>
              </thead>
              <tbody className="lg:divide-y divide-slate-100">
                {history.map(h => {
                  const when = moment(h.date), q = quantiteMouvement(h.type, Number(h.quantite));
                  return (
                    <tr key={h.id} className="lg:hover:bg-slate-50 transition-colors">
                      <td data-primary className={`${TD} font-semibold text-slate-900 break-words`}>{h.nom_produit ?? "Produit"}</td>
                      <td data-label="Type" className={TD}><Tag {...typeMouvement(h.type)} /></td>
                      <td data-label="Quantité" className={`${TD} text-right font-bold tabular-nums whitespace-nowrap ${h.status === "approved" ? q.color : "text-slate-500"}`}>{q.label}</td>
                      <td data-label="Décision" className={TD}><Tag {...(h.status === "approved" ? { label: "Approuvé", color: GREEN } : { label: "Rejeté", color: RED })} /></td>
                      <td data-label="Par" className={`${TD} text-slate-700`}>{h.action_by ?? "—"}</td>
                      <td data-label="Date" className={`${TD} text-slate-700 whitespace-nowrap`}>{when.jour} {when.heure}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {rejecting && (
        <Confirmation title="Rejeter le mouvement" subtitle={rejecting.nom_produit ?? undefined} message="Le stock ne changera pas." actionLabel="Rejeter" danger onClose={() => setRejecting(null)}
          onConfirm={async () => {
            const failure = await decide(rejecting, "reject");
            if (!failure) setRejecting(null);
            return failure;
          }} />
      )}
    </div>
  );
}
