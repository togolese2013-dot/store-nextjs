"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowLeftRight, ChevronLeft, ChevronRight, Loader2, Wallet } from "lucide-react";
import type { FinanceEntry, FinanceStats as Soldes } from "@/lib/admin-db";
import type { CaisseId, CaisseResume, Remise } from "@/lib/caisses";
import type { FinanceListType, FinanceMois } from "@/lib/finance";
import { CATEGORIES_DEPENSE, SANS_CATEGORIE } from "@/lib/finance-categories";
import { formatPrice } from "@/lib/utils";
import CaisseDetail from "@/components/admin/CaisseDetail";
import CaisseVendeur from "@/components/admin/CaisseVendeur";
import CaissesCartes, { RemisesEnAttente } from "@/components/admin/CaissesCartes";
import ClotureCaisse from "@/components/admin/ClotureCaisse";
import FilterBar, { CONTROL, FIELD } from "@/components/admin/FilterBar";
import { EcritureModal, SuppressionModal, TransfertModal } from "@/components/admin/FinanceModals";
import FinanceStats from "@/components/admin/FinanceStats";
import FinanceTable, { COMPTES } from "@/components/admin/FinanceTable";
import PageHeader from "@/components/admin/PageHeader";
import { useAdminSSE } from "@/components/admin/useAdminSSE";

export interface FinanceData {
  items:        FinanceEntry[];
  total:        number;
  montant:      number;
  stats:        Soldes;
  mois:         FinanceMois;
  utilisateurs: string[];
  caisses:      CaisseResume[];
  remises:      Remise[]; // waiting for an answer
}

interface Props {
  initialData: FinanceData; // expenses of the current month
  canCorrect:  boolean;     // change or delete an entry
  canClose:    boolean;
}

type Tab = FinanceListType | "caisses" | "cloture";
interface Filters { du: string; au: string; compte: string; categorie: string; utilisateur: string }
interface View { tab: Tab; q: string; filters: Filters; offset: number }

type Fenetre = { kind: "ecriture"; type: "depense" | "rentree"; entry?: FinanceEntry } | { kind: "transfert" } | { kind: "suppression"; entry: FinanceEntry };

const LIMIT = 50;
const TABS: { key: Tab; label: string; one: string }[] = [
  { key: "caisses",   label: "Caisses",    one: "" },
  { key: "depense",   label: "Dépenses",   one: "dépense" },
  { key: "rentree",   label: "Rentrées",   one: "rentrée" },
  { key: "transfert", label: "Transferts", one: "transfert" },
  { key: "cloture",   label: "Clôtures",   one: "" },
];
const CATEGORIES = { [SANS_CATEGORIE]: "À classer", ...Object.fromEntries(CATEGORIES_DEPENSE.map(c => [c, c])) };

const today = () => new Date().toISOString().slice(0, 10); // Lomé is on UTC all year
/** The page opens on the current month, like its cards. */
const defaults = (): Filters => ({ du: `${today().slice(0, 7)}-01`, au: today(), compte: "", categorie: "", utilisateur: "" });

export default function FinanceManager({ initialData, canCorrect, canClose }: Props) {
  const [data,    setData]    = useState(initialData);
  const [view,    setView]    = useState<View>(() => ({ tab: "caisses", q: "", filters: defaults(), offset: 0 }));
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState("");
  const [flash,   setFlash]   = useState("");
  const [fenetre, setFenetre] = useState<Fenetre | null>(null);
  const [openCloture, setOpenCloture] = useState(0);
  const [caisse, setCaisse] = useState<CaisseId | undefined>(undefined); // till being read
  const content = useRef<HTMLDivElement>(null);

  /* ── List: a newer request replaces the one under way ── */
  const pending = useRef<AbortController | null>(null);
  const timer   = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => { clearTimeout(timer.current); pending.current?.abort(); }, []);

  const load = useCallback(async (v: View, quiet = false) => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    if (!quiet) setLoading(true);
    setError("");
    const params = new URLSearchParams({ limit: String(LIMIT), offset: String(v.offset) });
    // Tills and closings have their own lists: only the figures are needed then
    params.set("type", v.tab === "cloture" || v.tab === "caisses" ? "depense" : v.tab);
    if (v.q.trim()) params.set("q", v.q.trim());
    for (const [key, value] of Object.entries(v.filters)) if (value) params.set(key, value);
    try {
      const res = await fetch(`/api/admin/finance?${params}`, { signal: controller.signal });
      if (!res.ok) throw new Error(String(res.status));
      setData(await res.json());
    } catch {
      if (controller.signal.aborted) return;
      setError("Les écritures n'ont pas pu être chargées. Vérifiez la connexion puis réessayez.");
    }
    setLoading(false);
  }, []);

  // A handover or a sale recorded on another device
  const { subscribe } = useAdminSSE();
  const latest = useRef(view);
  latest.current = view;
  useEffect(() => {
    let wait: ReturnType<typeof setTimeout> | undefined;
    const off = subscribe(e => {
      if (e.type !== "finance" && e.type !== "vente") return;
      clearTimeout(wait);
      wait = setTimeout(() => load(latest.current, true), 400);
    });
    return () => { off(); clearTimeout(wait); };
  }, [subscribe, load]);

  /** Any change but the page number goes back to the first page. */
  function show(patch: Partial<View>, delay = 0) {
    const next = { ...view, offset: 0, ...patch };
    if (next.tab !== "depense") next.filters = { ...next.filters, categorie: "" };
    setView(next);
    setLoading(true); // hides the rows of the previous view straight away
    pending.current?.abort();
    clearTimeout(timer.current);
    timer.current = setTimeout(() => load(next), delay);
  }

  function search(q: string, delay: number) {
    show({ q, ...((view.tab === "cloture" || view.tab === "caisses") && { tab: "depense" as const }) }, delay);
  }

  function showCloture() {
    if (canClose) setOpenCloture(n => n + 1);
    show({ tab: "cloture" });
    content.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const close = useCallback(() => setFenetre(null), []);
  function saved(message: string) {
    setFenetre(null);
    setFlash(message);
    setTimeout(() => setFlash(""), 3500);
    // The only row of the last page may just have been deleted
    const offset = fenetre?.kind === "suppression" && data.items.length === 1 ? Math.max(0, view.offset - LIMIT) : view.offset;
    const next = { ...view, offset };
    setView(next);
    load(next);
  }

  if (caisse !== undefined) {
    const back = () => { setCaisse(undefined); load(view, true); };
    return caisse === null ? <CaisseDetail onBack={back} /> : <CaisseVendeur id={caisse} onBack={back} />;
  }

  const { filters }  = view;
  const base         = defaults();
  const isDefault    = view.q === "" && (Object.keys(base) as (keyof Filters)[]).every(k => filters[k] === base[k]);
  const current      = TABS.find(t => t.key === view.tab)!;
  const totalPages   = Math.ceil(data.total / LIMIT);
  const pageButton   = "w-10 h-10 inline-flex items-center justify-center rounded-[10px] bg-slate-200/70 text-slate-700 hover:bg-slate-200 disabled:opacity-40 transition-colors";

  return (
    <div className="space-y-5">
      {flash && (
        <div role="status" className="fixed top-4 right-4 z-50 bg-emerald-800 text-white px-5 py-3 rounded-[12px] shadow-lg text-sm font-semibold">{flash}</div>
      )}

      <PageHeader
        title="Finances"
        searchValue={view.q}
        onSearchChange={q => search(q, 250)}
        onSearch={e => { e.preventDefault(); search(view.q, 0); }}
        searchPlaceholder="Description ou référence"
        extra={<>
          {/* On phones the search takes a line of its own, both buttons share the next one */}
          <span aria-hidden="true" className="basis-full -mt-2 sm:hidden" />
          <button type="button" onClick={() => setFenetre({ kind: "transfert" })} className={`${FIELD} inline-flex items-center gap-2 font-semibold`}>
            <ArrowLeftRight className="w-4 h-4" /> Transfert
          </button>
        </>}
        ctaLabel="Nouvelle écriture"
        onCtaClick={() => setFenetre({ kind: "ecriture", type: view.tab === "rentree" ? "rentree" : "depense" })}
      />

      <RemisesEnAttente remises={data.remises} onDone={saved} />

      <FinanceStats soldes={data.stats} mois={data.mois} canClose={canClose} onCloture={showCloture} />

      <div ref={content} role="group" aria-label="Affichage" className="grid grid-cols-3 gap-1.5 sm:flex sm:gap-2 scroll-mt-4">
        {TABS.map(t => (
          <button key={t.key} type="button" aria-pressed={view.tab === t.key} onClick={() => { if (view.tab !== t.key) { setOpenCloture(0); show({ tab: t.key }); } }}
            className={`${CONTROL} max-sm:px-0 max-sm:text-xs font-semibold whitespace-nowrap ${view.tab === t.key ? "bg-emerald-800 text-white" : "bg-slate-200/70 text-slate-700 hover:bg-slate-200"}`}>
            {t.label}
          </button>
        ))}
      </div>

      {view.tab === "caisses" ? <CaissesCartes caisses={data.caisses} onOpen={setCaisse} /> : view.tab === "cloture" ? <ClotureCaisse canClose={canClose} openRequest={openCloture} onSaved={() => load(view)} /> : (
        <>
          <FilterBar
            id="finance-filtres"
            filters={{ ...filters }}
            selects={[
              { key: "compte", label: "Compte", all: "Tous les comptes", options: COMPTES },
              ...(view.tab === "depense" ? [{ key: "categorie" as const, label: "Catégorie", all: "Toutes les catégories", options: CATEGORIES }] : []),
              { key: "utilisateur", label: "Utilisateur", all: "Tous les utilisateurs", options: Object.fromEntries(data.utilisateurs.map(u => [u, u])) },
            ]}
            onChange={patch => show({ filters: { ...filters, ...patch } })}
            onClear={() => show({ q: "", filters: defaults() })}
            canClear={!isDefault}
            summary={!loading && !error && (
              <p role="status">
                <strong className="text-slate-900">{data.total}</strong> {current.one}{data.total > 1 ? "s" : ""} ·{" "}
                <strong className="text-slate-900 tabular-nums">{formatPrice(data.montant)}</strong>
              </p>
            )}
          />

          {error && (
            <p role="alert" className="flex items-center gap-2 px-4 py-3 bg-red-100 rounded-[10px] text-red-800 text-sm">
              <AlertTriangle className="w-4 h-4 shrink-0" /> {error}
              <button type="button" onClick={() => load(view)} className="ml-auto shrink-0 font-semibold underline underline-offset-2">Réessayer</button>
            </p>
          )}

          {loading || (data.items.length === 0 && !error) ? (
            <div className="bg-white rounded-[12px] shadow-sm py-20 flex flex-col items-center gap-3 text-slate-500">
              {loading
                ? <><Loader2 className="w-8 h-8 animate-spin" /><p className="text-sm font-semibold">Chargement…</p></>
                : <>
                    <Wallet className="w-10 h-10 opacity-30" />
                    <p className="font-semibold">{current.one === "transfert" ? "Aucun" : "Aucune"} {current.one} sur cette période</p>
                    {(filters.du || filters.au) && (
                      <button type="button" onClick={() => show({ filters: { ...filters, du: "", au: "" } })} className="text-sm font-semibold underline underline-offset-2 hover:text-slate-800">Chercher dans toutes les dates</button>
                    )}
                  </>}
            </div>
          ) : !error && (
            <>
              <FinanceTable items={data.items} canCorrect={canCorrect}
                onEdit={entry => setFenetre({ kind: "ecriture", type: entry.type === "depense" ? "depense" : "rentree", entry })}
                onDelete={entry => setFenetre({ kind: "suppression", entry })} />
              {totalPages > 1 && (
                <div className="flex items-center justify-between">
                  <p className="text-sm text-slate-600">Page {view.offset / LIMIT + 1} sur {totalPages}</p>
                  <div className="flex gap-2">
                    <button type="button" aria-label="Page précédente" disabled={view.offset === 0} onClick={() => show({ offset: view.offset - LIMIT })} className={pageButton}><ChevronLeft className="w-4 h-4" /></button>
                    <button type="button" aria-label="Page suivante" disabled={view.offset + LIMIT >= data.total} onClick={() => show({ offset: view.offset + LIMIT })} className={pageButton}><ChevronRight className="w-4 h-4" /></button>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}

      {fenetre?.kind === "ecriture"    && <EcritureModal initialType={fenetre.type} entry={fenetre.entry} onClose={close} onSaved={saved} />}
      {fenetre?.kind === "transfert"   && <TransfertModal vendeurs={data.caisses.flatMap(c => (c.id === null ? [] : [{ id: c.id, nom: c.nom.trim() }]))} onClose={close} onSaved={saved} />}
      {fenetre?.kind === "suppression" && <SuppressionModal entry={fenetre.entry} onClose={close} onSaved={saved} />}
    </div>
  );
}
