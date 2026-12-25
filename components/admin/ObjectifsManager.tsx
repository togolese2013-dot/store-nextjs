"use client";

import { useCallback, useEffect, useState } from "react";
import { Pencil, Target } from "lucide-react";
import EtatCommission from "@/components/admin/EtatCommission";
import Fenetre, { Boutons, Chargement, Erreur, Flash } from "@/components/admin/Fenetre";
import MoisNav, { moisEnLettres } from "@/components/admin/MoisNav";
import PageHeader from "@/components/admin/PageHeader";
import { CARD, EMPTY, INPUT, LABEL, SECONDARY } from "@/components/admin/ui";
import { useAdminSSE } from "@/components/admin/useAdminSSE";
import type { ObjectifVendeur } from "@/lib/objectifs";
import { formatPrice } from "@/lib/utils";

/** Sales, goal and commission of each seller. Sellers only receive their own line. */
export default function ObjectifsManager({ moisActuel, admin }: { moisActuel: string; admin: boolean }) {
  const [mois,     setMois]     = useState(moisActuel);
  const [vendeurs, setVendeurs] = useState<ObjectifVendeur[] | null>(null);
  const [error,    setError]    = useState("");
  const [editing,  setEditing]  = useState<ObjectifVendeur | null>(null);
  const [flash,    setFlash]    = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const res  = await fetch(`/api/admin/ventes/objectifs?mois=${mois}`, { signal });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setVendeurs(data.items); setError("");
    } catch (err) {
      if (!signal?.aborted) setError((err as Error).message || "Erreur serveur.");
    }
  }, [mois]);
  useEffect(() => {
    const controller = new AbortController();
    setVendeurs(null);
    load(controller.signal);
    return () => controller.abort();
  }, [load]);
  const { subscribe } = useAdminSSE();
  useEffect(() => subscribe(e => { if (e.type === "vente") load(); }), [subscribe, load]);

  function done(message: string) {
    setFlash(message); setTimeout(() => setFlash(""), 3000); load();
  }
  const label = moisEnLettres(mois);

  return (
    <div className="space-y-5">
      <Flash message={flash} />
      <PageHeader title={admin ? "Objectifs" : "Mes objectifs"} />

      <MoisNav mois={mois} max={moisActuel} onChange={setMois} />

      {error && <Erreur message={error} onRetry={() => load()} />}
      {!vendeurs ? !error && <Chargement /> : vendeurs.length === 0 ? (
        <div className={EMPTY}><Target className="w-10 h-10 opacity-30" /><p className="font-semibold">Aucun vendeur</p></div>
      ) : (
        <ul className="grid md:grid-cols-2 xl:grid-cols-3 gap-2.5">
          {vendeurs.map(v => {
            const pct = v.objectif > 0 ? Math.max(0, Math.round((v.montant / v.objectif) * 100)) : 0;
            return (
              <li key={`${v.compte}_${v.id}`} className={`${CARD} min-w-0 p-5 text-sm`}>
                <div className="flex items-baseline justify-between gap-3">
                  <p className="min-w-0 font-bold text-slate-900 text-base break-words">{v.nom}</p>
                  {v.objectif > 0 && <p className="shrink-0 text-lg font-bold text-emerald-800 tabular-nums">{pct} %</p>}
                </div>
                {v.objectif > 0 && (
                  <div role="progressbar" aria-valuenow={Math.min(100, pct)} aria-valuemin={0} aria-valuemax={100} aria-label={`Objectif de ${v.nom}`} className="mt-2.5 h-2 rounded-full bg-slate-200 overflow-hidden">
                    <div className="h-full rounded-full bg-emerald-700" style={{ width: `${Math.min(100, pct)}%` }} />
                  </div>
                )}
                <p className="mt-2.5 text-slate-900 tabular-nums">
                  <b className="font-semibold">{formatPrice(v.montant)}</b>{v.objectif > 0 ? ` sur ${formatPrice(v.objectif)}` : ", aucun objectif"}
                </p>
                <p className="mt-0.5 text-slate-600 tabular-nums">
                  {v.ventes} vente{v.ventes > 1 ? "s" : ""}
                </p>
                {(v.taux > 0 || v.commission.periode) && <EtatCommission ligne={v.commission} mois={mois} clos={mois < moisActuel} admin={admin} onDone={done} />}
                {admin && <button type="button" onClick={() => setEditing(v)} className={`${SECONDARY} mt-4 w-full`}><Pencil className="w-4 h-4" /> Modifier l&apos;objectif</button>}
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-[13px] text-slate-600">Ventes de la boutique, payées ou à crédit, moins les retours du mois. Les commandes du site ne comptent pas. La commission suit les ventes entièrement payées dans le mois.</p>

      {editing && (
        <Modifier vendeur={editing} mois={mois} label={label} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); done("Objectif enregistré ✓"); }} />
      )}
    </div>
  );
}

function Modifier({ vendeur, mois, label, onSaved, onClose }: {
  vendeur: ObjectifVendeur; mois: string; label: string; onSaved: () => void; onClose: () => void;
}) {
  const [objectif, setObjectif] = useState(vendeur.objectif ? String(vendeur.objectif) : "");
  const [taux,     setTaux]     = useState(vendeur.taux ? String(vendeur.taux) : "");
  const [saving,   setSaving]   = useState(false);
  const [error,    setError]    = useState("");

  async function save() {
    if (saving) return;
    setSaving(true); setError("");
    const res = await fetch("/api/admin/ventes/objectifs", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: vendeur.id, compte: vendeur.compte, mois, objectif: Number(objectif) || 0, taux: Number(taux) || 0 }),
    }).catch(() => null);
    if (res?.ok) { onSaved(); return; }
    setError(res ? (await res.json().catch(() => ({}))).error ?? "Erreur serveur." : "Erreur réseau, réessayez.");
    setSaving(false);
  }

  return (
    <Fenetre title="Modifier l'objectif" subtitle={`${vendeur.nom} · ${label}`} busy={saving} onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); save(); }} className="space-y-4">
        <div>
          <label htmlFor="objectif-montant" className={LABEL}>Objectif du mois (FCFA)</label>
          <input id="objectif-montant" type="number" inputMode="numeric" min={0} placeholder="0" value={objectif} onChange={e => setObjectif(e.target.value)} className={`${INPUT} font-semibold tabular-nums`} />
        </div>
        <div>
          <label htmlFor="objectif-taux" className={LABEL}>Commission (%)</label>
          <input id="objectif-taux" type="number" inputMode="decimal" min={0} max={100} step="0.01" placeholder="0" value={taux} onChange={e => setTaux(e.target.value)} className={`${INPUT} font-semibold tabular-nums`} />
        </div>
        <p className="text-[13px] text-slate-600">Valable ce mois-ci et les suivants, jusqu&apos;au prochain changement.</p>
        {error && <Erreur message={error} />}
        <Boutons label="Enregistrer" saving={saving} onClose={onClose} />
      </form>
    </Fenetre>
  );
}
