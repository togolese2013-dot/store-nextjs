"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, Loader2, Wallet } from "lucide-react";
import type { CaisseResume, CompteVendeur, Operation, Remise } from "@/lib/caisses";
import type { Cloture, ClotureMode } from "@/lib/clotures";
import { nomSemaine, type Rappel } from "@/lib/semaine-caisse";
import { formatPrice } from "@/lib/utils";
import { Clotures, heure, quand, Remises, signed } from "@/components/admin/CaisseDetail";
import { ComptageModal, RemiseModal } from "@/components/admin/CaisseFenetres";
import { Chargement, Erreur, Flash } from "@/components/admin/Fenetre";
import { EcritureModal, TransfertModal } from "@/components/admin/FinanceModals";
import { compteLabel, jourLabel } from "@/components/admin/FinanceTable";
import PageHeader from "@/components/admin/PageHeader";
import { CARD, choice, EMPTY, PRIMARY, SECONDARY } from "@/components/admin/ui";
import { useAdminSSE } from "@/components/admin/useAdminSSE";

const COMPTES: { mode: ClotureMode; label: string }[] = [
  { mode: "especes",           label: "Espèces" },
  { mode: "mix_by_yas",        label: "Mixx" },
  { mode: "moov_money",        label: "Moov" },
  { mode: "virement_bancaire", label: "Virement" },
];

type Page =
  | { vue: "operations"; items: Operation[] }
  | { vue: "remises";    items: Remise[] }
  | { vue: "clotures";   items: Cloture[] };
type Vue = Page["vue"];

/** Cash only: the other accounts are neither handed over nor counted by a seller */
const VUES: { key: Vue; label: string; vide: string }[] = [
  { key: "operations", label: "Opérations", vide: "Aucune opération sur ce compte" },
  { key: "remises",    label: "Remises",    vide: "Aucune remise d'argent" },
  { key: "clotures",   label: "Clôtures",   vide: "Aucune clôture" },
];

const montantLabel = (n: number) => formatPrice(n).replace("-", "− ");

/** What is left to do at the end of the week. Stays until it is done. */
function RappelSemaine({ rappel, mienne, onRemettre, onCompter }: { rappel: Rappel; mienne: boolean; onRemettre: () => void; onCompter: () => void }) {
  const { montant, cloture, retard, semaine } = rappel;
  return (
    <div className={`flex flex-wrap items-center gap-3 px-4 py-3 rounded-[12px] text-sm ${retard ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-900"}`}>
      <div className="flex-1 min-w-[200px]">
        <p className="font-bold">{montant > 0 ? `${formatPrice(montant)} à remettre` : "Caisse à clôturer"}</p>
        <p>{nomSemaine(semaine)}{retard ? ", terminée" : ""}{montant > 0 && cloture ? ". La caisse est aussi à clôturer" : ""}.</p>
      </div>
      {mienne && (
        <div className="flex flex-wrap gap-2">
          {montant > 0 && <button type="button" onClick={onRemettre} className={PRIMARY}>Remettre l&apos;argent</button>}
          {cloture && <button type="button" onClick={onCompter} className={montant > 0 ? `${SECONDARY} bg-white` : PRIMARY}>Clôturer ma caisse</button>}
        </div>
      )}
    </div>
  );
}

function decrire(o: Operation): { titre: string; detail: string } {
  const texte = o.description?.trim(), vente = [o.client || texte || "Vente", o.reference].filter(Boolean).join(", ");
  switch (o.genre) {
    case "vente":        return { titre: vente, detail: "Vente" };
    case "annulation":   return { titre: vente, detail: "Vente annulée" };
    case "encaissement": return { titre: vente, detail: "Ancienne vente payée" };
    case "rentree":      return { titre: texte || "Rentrée", detail: "Rentrée" };
    case "depense":      return { titre: texte || o.categorie || "Dépense", detail: texte && o.categorie ? `Dépense, ${o.categorie}` : "Dépense" };
    case "remise":       return { titre: "Argent remis", detail: "Vers la caisse principale" };
    case "don":          return { titre: "Argent reçu", detail: o.autre === "especes" ? "De la caisse principale" : `De ${compteLabel(o.autre)}` };
    case "transfert":    return { titre: `${o.montant < 0 ? "Vers" : "Depuis"} ${compteLabel(o.autre)}`, detail: "Transfert" };
  }
}

function Operations({ items }: { items: Operation[] }) {
  return (
    <ul className={`${CARD} px-4 divide-y divide-slate-100`}>
      {items.map(o => {
        const { titre, detail } = decrire(o);
        // Typed on another day than the one it counts for: the hour would mislead
        const moment = o.created_at.slice(0, 10) === o.date_entree.slice(0, 10) ? ` ${heure(o.created_at)}` : "";
        return (
          <li key={o.id} className="py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold text-slate-900 break-words">{titre}</p>
              <p className="text-xs text-slate-600">{detail} · {jourLabel(o.date_entree)}{moment}</p>
            </div>
            <p className={`shrink-0 font-bold tabular-nums ${o.montant < 0 ? "text-red-700" : "text-emerald-700"}`}>{signed(o.montant)}</p>
          </li>
        );
      })}
    </ul>
  );
}

interface Props {
  /** Left out: the seller's own till, with its actions. Given: read by an administrator. */
  id?:          number;
  canDepenser?: boolean;
  onBack?:      () => void;
}

/** The till of a seller, one account at a time: their cash, then the accounts shared by the shop. */
export default function CaisseVendeur({ id, canDepenser = false, onBack }: Props) {
  const mienne = id === undefined;
  const [caisse,  setCaisse]  = useState<CaisseResume | null>(null);
  const [comptes, setComptes] = useState<CompteVendeur[]>([]);
  const [mode,    setMode]    = useState<ClotureMode>("especes");
  const [vue,     setVue]     = useState<Vue>("operations");
  const [page,    setPage]    = useState<(Page & { mode: ClotureMode; total: number }) | null>(null);
  const [error,   setError]   = useState("");
  const [flash,   setFlash]   = useState("");
  const [more,    setMore]    = useState(false);
  const [fenetre, setFenetre] = useState<"depense" | "transfert" | "remise" | "comptage" | null>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  const load = useCallback(async (previous?: Page) => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setError("");
    setMore(!!previous);
    const params = new URLSearchParams({ offset: String(previous?.items.length ?? 0), ...(vue === "operations" ? { compte: mode } : { onglet: vue }) });
    if (id !== undefined) params.set("id", String(id));
    try {
      const res  = await fetch(`/api/admin/finance/caisse?${params}`, { signal: controller.signal });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      setCaisse(body.caisse);
      setComptes(body.soldes);
      setPage({ vue, mode, total: body.total, items: [...(previous?.items ?? []), ...body.items] } as Page & { mode: ClotureMode; total: number });
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error && !(err instanceof TypeError) && err.message ? err.message : "La caisse n'a pas pu être chargée. Vérifiez la connexion puis réessayez.");
    }
    setMore(false);
  }, [id, mode, vue]);

  useEffect(() => { load(); }, [load]);

  // A sale, or an answer to a handover, recorded on another device
  const { subscribe } = useAdminSSE();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = subscribe(e => {
      if (e.type !== "finance" && e.type !== "vente") return;
      clearTimeout(timer);
      timer = setTimeout(() => load(), 400);
    });
    return () => { off(); clearTimeout(timer); };
  }, [subscribe, load]);

  const show = (nextMode: ClotureMode, nextVue: Vue = "operations") => { setMode(nextMode); setVue(nextVue); };

  const close = useCallback(() => setFenetre(null), []);
  function saved(message: string) {
    const nextMode = fenetre === "remise" || fenetre === "comptage" ? "especes" : mode;
    const nextVue  = fenetre === "remise" ? "remises" : fenetre === "comptage" ? "clotures" : "operations";
    setFenetre(null);
    setFlash(message);
    setTimeout(() => setFlash(""), 3500);
    if (nextMode === mode && nextVue === vue) load(); else show(nextMode, nextVue);
  }

  const header = mienne ? <PageHeader title="Ma caisse" />
    : <PageHeader title={caisse ? `Caisse de ${caisse.nom.trim()}` : "Caisse"}
        extra={<button type="button" onClick={onBack} className={SECONDARY}><ChevronLeft className="w-4 h-4" /> Toutes les caisses</button>} />;
  const compte = comptes.find(c => c.mode === mode);

  if (!caisse || !compte) return <div className="space-y-5">{header}{error ? <Erreur message={error} onRetry={() => load()} /> : <Chargement />}</div>;

  const { semaine, rappel, derniere_cloture: cloture, en_attente } = caisse;
  const especes     = mode === "especes";
  const debut       = compte.disponible - compte.entrees + compte.sorties;
  const disponibles = Object.fromEntries(comptes.map(c => [c.mode, c.mode === "especes" ? c.disponible - en_attente : c.disponible]));
  const ready       = page?.vue === vue && page.mode === mode;
  const juste       = !cloture || Math.abs(cloture.ecart) < 0.01;
  const actions     = [
    ...(especes ? [{ label: "Remettre", run: () => setFenetre("remise"), off: caisse.solde - en_attente <= 0 }] : []),
    ...(canDepenser ? [{ label: "Dépense", run: () => setFenetre("depense"), off: false }, { label: "Transfert", run: () => setFenetre("transfert"), off: false }] : []),
  ];

  return (
    <div className="space-y-4">
      <Flash message={flash} />
      {header}

      {rappel && <RappelSemaine rappel={rappel} mienne={mienne} onRemettre={() => setFenetre("remise")} onCompter={() => setFenetre("comptage")} />}

      <div role="group" aria-label="Compte" className="grid grid-cols-4 gap-1 p-1 rounded-[12px] bg-slate-200/70">
        {COMPTES.map(c => (
          <button key={c.mode} type="button" aria-pressed={mode === c.mode} onClick={() => show(c.mode)}
            className={`h-11 rounded-[9px] text-[13px] sm:text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${mode === c.mode ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}>
            {c.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4 items-start">
        <div className="space-y-2">
          <div className="bg-emerald-800 text-white rounded-[12px] p-4 sm:p-5">
            <p className="text-sm text-emerald-100">{especes ? (mienne ? "Dans ma caisse, en espèces" : "En espèces") : `${compteLabel(mode)}, toute la boutique`}</p>
            <p className="mt-0.5 text-3xl font-bold tabular-nums whitespace-nowrap">{montantLabel(compte.disponible)}</p>
            <p className="mt-1 text-xs text-emerald-100">{semaine && nomSemaine(semaine)}</p>
            <dl className="mt-4 pt-3 border-t border-white/20 grid grid-cols-2 gap-3">
              {([[mienne ? "Mes entrées" : "Ses entrées", signed(compte.entrees)], [mienne ? "Mes sorties" : "Ses sorties", `− ${formatPrice(compte.sorties)}`]]).map(([label, value]) => (
                <div key={label}><dt className="text-xs text-emerald-100">{label}</dt><dd className="font-bold tabular-nums whitespace-nowrap">{value}</dd></div>
              ))}
            </dl>
            {especes && Math.abs(debut) >= 0.01 && <p className="mt-2 text-xs text-emerald-100">Au début de la semaine : {montantLabel(debut)}</p>}
            {mienne && actions.length > 0 && (
              <div className="mt-4 flex gap-2">
                {actions.map((a, i) => (
                  <button key={a.label} type="button" onClick={a.run} disabled={a.off}
                    className={`flex-1 h-11 rounded-[10px] text-sm font-bold transition-colors disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 ${i === 0 ? "bg-white text-emerald-900 hover:bg-emerald-50" : "bg-white/15 hover:bg-white/25"}`}>
                    {a.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          {especes && en_attente > 0 && (
            <div className="px-4 py-3 rounded-[12px] bg-amber-100 text-amber-900 text-sm">
              <p className="font-bold">{formatPrice(en_attente)} en attente</p>
              <p>{mienne ? "Votre caisse" : "La caisse"} baissera quand un responsable confirmera.</p>
            </div>
          )}
          {especes && (
            <div className={`${CARD} px-4 py-3 flex items-center justify-between gap-3 text-sm text-slate-600`}>
              <p>Dernière clôture : <strong className={juste ? "text-slate-900" : "text-red-700"}>{cloture ? quand(cloture.created_at) : "jamais faite"}{!juste && `, écart ${signed(cloture!.ecart)}`}</strong></p>
              {mienne && <button type="button" onClick={() => setFenetre("comptage")} className="shrink-0 py-1 font-semibold text-emerald-800 underline underline-offset-2">Compter</button>}
            </div>
          )}
        </div>

        <div className="min-w-0 space-y-2">
          {especes ? (
            <div role="group" aria-label="Affichage" className="grid grid-cols-3 gap-1.5">
              {VUES.map(v => <button key={v.key} type="button" aria-pressed={vue === v.key} onClick={() => setVue(v.key)} className={`${choice(vue === v.key)} px-1`}>{v.label}</button>)}
            </div>
          ) : <h2 className="text-sm font-semibold text-slate-600">{mienne ? "Mes opérations" : "Ses opérations"}, {compteLabel(mode)}</h2>}

          {error && <Erreur message={error} onRetry={() => load()} />}
          {!ready ? !error && <Chargement /> : page.items.length === 0 ? (
            <div className={EMPTY}><Wallet className="w-10 h-10 opacity-30" /><p className="font-semibold">{VUES.find(v => v.key === vue)!.vide}</p></div>
          ) : (
            <>
              {page.vue === "operations" ? <Operations items={page.items} /> : page.vue === "remises" ? <Remises items={page.items} /> : <Clotures items={page.items} />}
              {page.items.length < page.total && (
                <button type="button" disabled={more} onClick={() => load(page)} className={`${SECONDARY} w-full`}>
                  {more && <Loader2 className="w-4 h-4 animate-spin" />} Voir plus
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {fenetre === "depense"   && <EcritureModal initialType="depense" caisseSeule compteInitial={mode} disponibles={disponibles} onClose={close} onSaved={saved} />}
      {fenetre === "transfert" && <TransfertModal compteInitial={mode} disponibles={disponibles} onClose={close} onSaved={saved} />}
      {fenetre === "remise"    && <RemiseModal   caisse={caisse} onClose={close} onSaved={saved} onStale={() => load()} />}
      {fenetre === "comptage"  && <ComptageModal caisse={caisse} onClose={close} onSaved={saved} onStale={() => load()} />}
    </div>
  );
}
