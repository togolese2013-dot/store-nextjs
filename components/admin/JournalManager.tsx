"use client";

import { useCallback, useEffect, useState } from "react";
import { History, Loader2, ShieldCheck } from "lucide-react";
import type { Personne } from "@/lib/journal";
import type { EtatChaine } from "@/lib/journal-chaine";
import { DOMAINES, type LigneJournal } from "@/lib/journal-regles";
import { Champ, Liste } from "@/components/admin/Champ";
import { Chargement, Erreur } from "@/components/admin/Fenetre";
import PageHeader from "@/components/admin/PageHeader";
import Pagination from "@/components/admin/Pagination";
import { CARD, EMPTY, INPUT, SECONDARY } from "@/components/admin/ui";

interface Data { items: LigneJournal[]; total: number; limit: number; personnes: Personne[] }

const VIDE = { auteur: "", domaine: "", du: "", au: "" };

const jour  = (date: string) => new Date(date).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const heure = (date: string) => new Date(date).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

/** Who changed what, and when. */
export default function JournalManager() {
  const [filtres, setFiltres] = useState(VIDE);
  const [offset,  setOffset]  = useState(0);
  const [data,    setData]    = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ offset: String(offset) });
      for (const [key, value] of Object.entries(filtres)) if (value) params.set(key, value);
      const res  = await fetch(`/api/admin/journal?${params}`, { signal, cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      setData(body); setError("");
    } catch (err) {
      if (!signal?.aborted) setError((err as Error).message || "L'historique n'a pas pu être chargé.");
    }
    if (!signal?.aborted) setLoading(false);
  }, [filtres, offset]);
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const filtrer = (patch: Partial<typeof VIDE>) => { setFiltres(f => ({ ...f, ...patch })); setOffset(0); };
  const jours: { titre: string; lignes: LigneJournal[] }[] = [];
  for (const ligne of data?.items ?? []) {
    const titre = jour(ligne.date);
    if (jours.at(-1)?.titre !== titre) jours.push({ titre, lignes: [] });
    jours.at(-1)!.lignes.push(ligne);
  }

  return (
    <div className="space-y-4 max-w-4xl">
      <PageHeader title="Historique" />
      <div className={`${CARD} p-4 grid grid-cols-2 lg:grid-cols-4 gap-3`}>
        <Champ label="Personne">
          <Liste value={filtres.auteur} onChange={e => filtrer({ auteur: e.target.value })}>
            <option value="">Toutes</option>
            {data?.personnes.map(p => <option key={`${p.compte}_${p.id}`} value={`${p.compte}_${p.id}`}>{p.nom}</option>)}
          </Liste>
        </Champ>
        <Champ label="Sujet">
          <Liste value={filtres.domaine} onChange={e => filtrer({ domaine: e.target.value })}>
            <option value="">Tous</option>
            {Object.entries(DOMAINES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </Liste>
        </Champ>
        <Champ label="Du"><input type="date" value={filtres.du} max={filtres.au || undefined} onChange={e => filtrer({ du: e.target.value })} className={INPUT} /></Champ>
        <Champ label="Au"><input type="date" value={filtres.au} min={filtres.du || undefined} onChange={e => filtrer({ au: e.target.value })} className={INPUT} /></Champ>
      </div>

      {error && <Erreur message={error} onRetry={() => load()} />}
      {!data ? !error && <Chargement /> : data.items.length === 0 ? (
        <div className={EMPTY}><History className="w-10 h-10 opacity-30" /><p className="font-semibold">Aucune action</p></div>
      ) : (
        <div aria-busy={loading} className={`space-y-4 transition-opacity ${loading ? "opacity-50" : ""}`}>
          {jours.map(({ titre, lignes }) => (
            <section key={titre}>
              <h2 className="mb-2 text-sm font-semibold text-slate-600 first-letter:uppercase">{titre}</h2>
              <ul className={`${CARD} divide-y divide-slate-100`}>
                {lignes.map(l => (
                  <li key={l.id} className="px-4 py-3 flex gap-3 text-sm">
                    <time dateTime={l.date} className="w-11 shrink-0 text-slate-600 tabular-nums">{heure(l.date)}</time>
                    <div className="min-w-0">
                      <p className="text-slate-900 break-words"><b className="font-semibold">{l.action}</b>{l.cible && ` : ${l.cible}`}</p>
                      <p className="text-[13px] text-slate-600 break-words">{l.auteur}{l.ip && `, adresse ${l.ip}`}</p>
                      {l.details.map((d, i) => <p key={i} className="text-[13px] text-slate-600 break-words">{d}</p>)}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <Pagination offset={offset} limit={data.limit} total={data.total} label="actions" loading={loading} onChange={setOffset} />
        </div>
      )}
      <Verification />
    </div>
  );
}

/** Checks that no line was changed or removed since it was written. */
function Verification() {
  const [etat,    setEtat]    = useState<EtatChaine | null>(null);
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState("");

  async function verifier() {
    setLoading(true); setError(""); setEtat(null);
    try {
      const res  = await fetch("/api/admin/journal/verification", { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      setEtat(body);
    } catch (err) {
      setError((err as Error).message || "La vérification n'a pas abouti.");
    }
    setLoading(false);
  }

  return (
    <div className={`${CARD} p-4 space-y-3`}>
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex-1 min-w-56 text-[13px] text-slate-600">Rien n&apos;est effacé. Les mots de passe ne sont jamais notés.</p>
        <button type="button" onClick={verifier} disabled={loading} className={SECONDARY}>
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />} Vérifier l&apos;historique
        </button>
      </div>
      {error && <Erreur message={error} />}
      {etat && (etat.rupture ? (
        <Erreur message={`Une ligne a été modifiée ou supprimée vers le ${jour(etat.rupture.date)} à ${heure(etat.rupture.date)}. Comparez avec une sauvegarde.`} />
      ) : (
        <p role="status" className="text-sm font-semibold text-emerald-800">Aucune modification : {etat.lignes.toLocaleString("fr-FR")} lignes vérifiées.</p>
      ))}
      {etat && !etat.verrou && <p className="text-sm text-amber-800">Le verrou de la base n&apos;est pas encore posé : une modification serait vue ici, mais pas empêchée.</p>}
    </div>
  );
}
