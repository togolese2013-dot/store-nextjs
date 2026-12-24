"use client";

import { useEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import ArticlesVente from "@/components/admin/ArticlesVente";
import Fenetre, { Boutons, Chargement, Erreur } from "@/components/admin/Fenetre";
import RechercheProduit, { useStockBoutique } from "@/components/admin/RechercheProduit";
import { choice, INPUT, LABEL } from "@/components/admin/ui";
import { MODES } from "@/components/admin/VentesTable";
import type { Facture } from "@/lib/admin-db";
import type { Etat, RetourPreview } from "@/lib/retours";
import { formatPrice } from "@/lib/utils";
import { ajouterArticle, type VenteArticle } from "@/lib/vente-brouillon";
import { MODES_VENTE, type ModeVente } from "@/lib/ventes-regles";

const STEP = "w-10 h-10 inline-flex items-center justify-center rounded-[10px] text-slate-700 hover:bg-slate-200 disabled:opacity-30 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600";

/** Articles brought back by the client: money given back, or other articles instead. */
export default function RetourVente({ facture, canExchange, onDone, onClose }: {
  facture: Pick<Facture, "id" | "reference" | "client_nom">; canExchange: boolean; onDone: () => void; onClose: () => void;
}) {
  const [preview, setPreview] = useState<RetourPreview | null>(null);
  const [error,   setError]   = useState("");
  const [saving,  setSaving]  = useState(false);
  const [rendus,  setRendus]  = useState<Record<number, { qty: number; etat: Etat }>>({});
  const [echange, setEchange] = useState(false);
  const [mode,    setMode]    = useState<ModeVente>("especes");
  const [motif,   setMotif]   = useState("");
  const [items,   setItems]   = useState<VenteArticle[]>([]);
  const cle     = useRef("");     // same key for every attempt: the return is saved once
  const sending = useRef(false);

  useEffect(() => {
    cle.current = crypto.randomUUID();
    fetch(`/api/admin/ventes/factures/${facture.id}/retour`)
      .then(async res => { const data = await res.json(); if (res.ok) setPreview(data); else setError(data.error ?? "Erreur serveur."); })
      .catch(() => setError("Erreur réseau, réessayez."));
  }, [facture.id]);

  const lignes    = preview?.lignes ?? [];
  const valeur    = lignes.reduce((s, l) => s + l.valeurs[rendus[l.ligne]?.qty ?? 0], 0);
  const dette     = Math.min(valeur, preview?.reste ?? 0);
  const rembourse = valeur - dette;
  const nouveau   = echange ? items.reduce((s, i) => s + i.prix * i.qty, 0) : 0;
  const solde     = rembourse - nouveau; // above zero: given back to the client
  const restants  = lignes.filter(l => l.restant > 0);

  function setRendu(ligne: number, patch: { qty?: number; etat?: Etat }) {
    setRendus(r => ({ ...r, [ligne]: { ...(r[ligne] ?? { qty: 0, etat: "revendable" }), ...patch } }));
    setError("");
  }

  async function submit() {
    if (sending.current) return;
    const choisis = Object.entries(rendus).filter(([, r]) => r.qty > 0).map(([ligne, r]) => ({ ligne: Number(ligne), ...r }));
    if (choisis.length === 0) { setError("Choisissez au moins un article rendu."); return; }
    if (echange && items.length === 0) { setError("Ajoutez l'article donné en échange."); return; }
    sending.current = true;
    setSaving(true); setError("");
    let failure = "";
    try {
      const res = await fetch(`/api/admin/ventes/factures/${facture.id}/retour`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cle: cle.current, lignes: choisis, mode, motif: motif || undefined,
          echange: echange ? { total: nouveau, items: items.map(i => ({ produit_id: i.produit_id, variant_id: i.variant_id, qty: i.qty, prix: i.prix })) } : undefined,
        }),
      });
      if (!res.ok) failure = (await res.json().catch(() => ({}))).error ?? "Erreur serveur.";
    } catch {
      failure = "Connexion perdue. Réessayez : le retour ne sera pas enregistré deux fois.";
    }
    if (!failure) { onDone(); return; }
    sending.current = false;
    setSaving(false); setError(failure);
  }

  return (
    <Fenetre title="Retour ou échange" subtitle={`${facture.client_nom} · ${facture.reference}`} busy={saving} onClose={onClose}>
      {!preview ? (error ? <Erreur message={error} /> : <Chargement />) : restants.length === 0 ? (
        <p className="py-4 text-center text-sm text-slate-600">Tous les articles de cette vente ont déjà été rendus.</p>
      ) : (
        <form onSubmit={e => { e.preventDefault(); submit(); }} className="space-y-5">
          <ul className="divide-y divide-slate-200 [&>li:first-child]:pt-0 [&>li:last-child]:pb-0">
            {restants.map(l => {
              const { qty, etat } = rendus[l.ligne] ?? { qty: 0, etat: "revendable" };
              return (
                <li key={l.ligne} className="py-3 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 break-words leading-snug">{l.nom}</p>
                      <p className="mt-0.5 text-[13px] text-slate-600">
                        {formatPrice(l.valeurs[1])}, vendu {l.vendu}{l.restant < l.vendu && `, déjà rendu ${l.vendu - l.restant}`}
                      </p>
                    </div>
                    <div className="shrink-0 flex items-center rounded-[10px] bg-slate-200/70">
                      <button type="button" aria-label={`Un de moins, ${l.nom}`} disabled={qty === 0} onClick={() => setRendu(l.ligne, { qty: qty - 1 })} className={STEP}><Minus className="w-3.5 h-3.5" /></button>
                      <span aria-live="polite" className="w-7 text-center font-semibold text-slate-900 tabular-nums">{qty}</span>
                      <button type="button" aria-label={`Un de plus, ${l.nom}`} disabled={qty >= l.restant} onClick={() => setRendu(l.ligne, { qty: qty + 1 })} className={STEP}><Plus className="w-3.5 h-3.5" /></button>
                    </div>
                  </div>
                  {qty > 0 && (
                    <div role="group" aria-label={`État de l'article ${l.nom}`} className="mt-2.5 grid grid-cols-2 gap-2">
                      <button type="button" aria-pressed={etat === "revendable"} onClick={() => setRendu(l.ligne, { etat: "revendable" })} className={choice(etat === "revendable")}>Revendable</button>
                      <button type="button" aria-pressed={etat === "abime"} onClick={() => setRendu(l.ligne, { etat: "abime" })} className={choice(etat === "abime")}>Abîmé</button>
                      {etat === "abime" && <p className="col-span-2 text-[13px] text-slate-600">Il ne revient pas dans le stock.</p>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {canExchange && (
            <div role="group" aria-labelledby="retour-action">
              <p id="retour-action" className={LABEL}>Que faire ?</p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" aria-pressed={!echange} onClick={() => setEchange(false)} className={choice(!echange)}>Rembourser</button>
                <button type="button" aria-pressed={echange} onClick={() => setEchange(true)} className={choice(echange)}>Échanger</button>
              </div>
            </div>
          )}
          {echange && <NouveauxArticles items={items} onChange={setItems} />}

          {(rembourse > 0 || nouveau > 0) && solde !== 0 && (
            <div role="group" aria-labelledby="retour-mode">
              <p id="retour-mode" className={LABEL}>{solde > 0 ? "Rendu en" : "Encaissé en"}</p>
              <div className="grid grid-cols-2 gap-2">
                {MODES_VENTE.map(m => <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={`${choice(mode === m)} !px-2`}>{MODES[m]}</button>)}
              </div>
            </div>
          )}

          <div>
            <label htmlFor="retour-motif" className={LABEL}>Motif</label>
            <input id="retour-motif" type="text" maxLength={500} placeholder="Facultatif" value={motif} onChange={e => setMotif(e.target.value)} className={INPUT} />
          </div>

          <dl className="p-4 rounded-[12px] bg-emerald-800 text-white text-sm tabular-nums [&>div]:flex [&>div]:justify-between [&>div]:gap-3 space-y-1">
            {(dette > 0 || echange) && <div className="text-emerald-100"><dt>Valeur des articles rendus</dt><dd>{formatPrice(valeur)}</dd></div>}
            {dette > 0 && <div className="text-emerald-100"><dt>Retiré de sa dette</dt><dd>− {formatPrice(dette)}</dd></div>}
            {echange && <div className="text-emerald-100"><dt>Nouveaux articles</dt><dd>{formatPrice(nouveau)}</dd></div>}
            <div className="items-baseline"><dt>{solde < 0 ? "À encaisser" : "À rendre au client"}</dt><dd className="text-xl font-bold">{formatPrice(Math.abs(solde))}</dd></div>
          </dl>
          {error && <Erreur message={error} />}
          <Boutons label={echange ? "Valider l'échange" : "Valider le retour"} saving={saving} disabled={valeur === 0 && !Object.values(rendus).some(r => r.qty > 0)} onClose={onClose} />
          <p className="text-[13px] text-slate-600">Un retour enregistré ne peut plus être modifié.</p>
        </form>
      )}
    </Fenetre>
  );
}

function NouveauxArticles({ items, onChange }: { items: VenteArticle[]; onChange: (items: VenteArticle[]) => void }) {
  const { stock, state, load } = useStockBoutique();
  return (
    <div>
      <p className={LABEL}>Article donné en échange</p>
      <RechercheProduit stock={stock} state={state} onRetry={load} onChoose={p => onChange(ajouterArticle(items, p))} />
      {items.length > 0 && <ArticlesVente items={items} onChange={onChange} />}
    </div>
  );
}
