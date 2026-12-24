"use client";

import { useCallback, useEffect, useState } from "react";
import { BadgePercent, Check, Loader2 } from "lucide-react";
import Fenetre, { Erreur } from "@/components/admin/Fenetre";
import { PRIMARY, SECONDARY } from "@/components/admin/ui";
import { useAdminSSE } from "@/components/admin/useAdminSSE";
import type { DemandeRemise } from "@/lib/remises";
import { formatPrice } from "@/lib/utils";
import { pourcentRemise } from "@/lib/ventes-regles";

/** For administrators, on every page: discounts waiting for their agreement. */
export default function RemisesAValider() {
  const [demandes, setDemandes] = useState<DemandeRemise[]>([]);
  const [open,     setOpen]     = useState(false);
  const [saving,   setSaving]   = useState(false);
  const [error,    setError]    = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/ventes/remises").catch(() => null);
    if (!res?.ok) return;
    const { items } = await res.json();
    setDemandes(items);
    if (items.length === 0) setOpen(false);
  }, []);

  const { subscribe } = useAdminSSE();
  useEffect(() => {
    load();
    const unsubscribe = subscribe(e => { if (e.type === "remise" || e.type === "connected") load(); });
    // A phone that was asleep has missed the live messages
    const onVisible = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { unsubscribe(); document.removeEventListener("visibilitychange", onVisible); };
  }, [load, subscribe]);

  async function answer(id: number, accepter: boolean) {
    if (saving) return;
    setSaving(true); setError("");
    const res = await fetch(`/api/admin/ventes/remises/${id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accepter }),
    }).catch(() => null);
    if (!res?.ok) setError(res ? (await res.json().catch(() => ({}))).error ?? "Erreur serveur." : "Pas de connexion, réessayez.");
    await load();
    setSaving(false);
  }

  const d = demandes[0];
  if (!d) return null;
  return (
    <>
      {/* Above the bar at the bottom of the sale pages on phones */}
      <button type="button" onClick={() => { setError(""); setOpen(true); }}
        className="fixed right-4 bottom-40 lg:right-6 lg:bottom-6 z-40 h-12 px-4 inline-flex items-center gap-2 rounded-[12px] shadow-lg bg-amber-100 ring-1 ring-amber-300 text-amber-800 text-sm font-semibold hover:bg-amber-200 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
        <BadgePercent className="w-5 h-5" /> Remise à valider{demandes.length > 1 && ` (${demandes.length})`}
      </button>

      {open && (
        <Fenetre title="Remise à valider" busy={saving} onClose={() => setOpen(false)}>
          <div className="space-y-4 text-sm">
            <div>
              <p className="text-base font-bold text-slate-900">{d.vendeur} demande {pourcentRemise(d.remise, d.sous_total).toLocaleString("fr-FR")} %</p>
              <p className="mt-0.5 text-slate-600">{d.client_nom || "Client sans nom"}, à {new Date(d.created_at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</p>
            </div>
            <dl className="py-3 border-y border-slate-200 space-y-1.5 tabular-nums [&>div]:flex [&>div]:justify-between [&>div]:gap-3 [&_dt]:text-slate-600 [&_dd]:font-semibold [&_dd]:text-slate-900">
              <div><dt>Sous-total</dt><dd>{formatPrice(d.sous_total)}</dd></div>
              <div><dt>Remise</dt><dd>− {formatPrice(d.remise)}</dd></div>
              <div><dt>Total</dt><dd>{formatPrice(d.sous_total - d.remise)}</dd></div>
            </dl>
            <p className="text-slate-900 break-words"><span className="text-slate-600">Motif :</span> {d.motif}</p>
            {error && <Erreur message={error} />}
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => answer(d.id, false)} disabled={saving} className={SECONDARY}>Refuser</button>
              <button type="button" onClick={() => answer(d.id, true)} disabled={saving} className={PRIMARY}>
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Accepter
              </button>
            </div>
          </div>
        </Fenetre>
      )}
    </>
  );
}
