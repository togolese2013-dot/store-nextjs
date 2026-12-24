"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowDownLeft, QrCode, Check, ChevronLeft, ChevronRight, Loader2, Package, Search, X } from "lucide-react";
import type { BoutiqueJour, BoutiqueMouvement, BoutiqueStats, BoutiqueStockItem } from "@/lib/admin-db";
import PageHeader from "@/components/admin/PageHeader";
import StockBoutiqueStats from "@/components/admin/StockBoutiqueStats";
import StockBoutiqueTable, { canWithdraw } from "@/components/admin/StockBoutiqueTable";
import { CONTROL, FIELD, Select } from "@/components/admin/FilterBar";

interface Props {
  initialStats:     BoutiqueStats;
  initialJours:     BoutiqueJour[];
  initialItems:     BoutiqueStockItem[];
  initialTotal:     number;
  initialMovements: BoutiqueMouvement[];
  canAjustement?:   boolean;
}

interface Entree {
  id:           number;
  nom_produit:  string;
  reference:    string;
  quantite:     number;
  motif:        string | null;
  ref_commande: string | null;
  created_at:   string;
}

type Tab    = "stock" | "entrees";
type Filter = "all" | "faible" | "epuise";
interface View { tab: Tab; q: string; filter: Filter; offset: number }

interface Retrait {
  products: BoutiqueStockItem[] | null; // null while loading
  product:  BoutiqueStockItem | null;
  search:   string;
  qty:      string;
  motif:    string;
  ref:      string;
  saving:   boolean;
  error:    string;
}

const MOTIFS = [
  "Défaut produit",
  "Demande client",
  "Produit endommagé",
  "Périmé / expiré",
  "Vol / perte",
  "Retour après commande",
  "Autre",
];

const LIMIT = 50;
const LOAD_ERROR = "Le stock n'a pas pu être chargé. Vérifiez la connexion puis réessayez.";

const units     = (n: number) => `${n} unité${n > 1 ? "s" : ""}`;
const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Day and time in Lomé, identical on the server and in the browser. */
function moment(value: string) {
  const date = new Date(value), timeZone = "Africa/Lome";
  const iso  = (d: Date) => d.toISOString().slice(0, 10); // Lomé is on UTC all year
  const jour = iso(date) === iso(new Date()) ? "Aujourd'hui"
    : iso(date) === iso(new Date(Date.now() - 864e5)) ? "Hier"
    : date.toLocaleDateString("fr-FR", { timeZone });
  return { jour, heure: date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone }) };
}

/** An adjustment holds the new stock level, the other movements a number of units. */
function quantity(m: BoutiqueMouvement) {
  if (m.type === "ajustement") return { label: `Stock fixé à ${m.quantite}`, color: "text-slate-700" };
  return m.type === "entree" ? { label: `+ ${m.quantite}`, color: "text-emerald-700" } : { label: `− ${m.quantite}`, color: "text-red-700" };
}

export default function StockBoutiqueManager({
  initialStats, initialJours, initialItems, initialTotal, initialMovements, canAjustement = true,
}: Props) {
  const [stats,     setStats]     = useState(initialStats);
  const [jours,     setJours]     = useState(initialJours);
  const [items,     setItems]     = useState(initialItems);
  const [movements, setMovements] = useState(initialMovements);
  const [entrees,   setEntrees]   = useState<Entree[]>([]);
  const [total,     setTotal]     = useState(initialTotal);
  const [view,      setView]      = useState<View>({ tab: "stock", q: "", filter: "all", offset: 0 });
  const [loading,   setLoading]   = useState(false);
  const [listError, setListError] = useState("");
  const [flash,     setFlash]     = useState("");
  const [retrait,   setRetrait]   = useState<Retrait | null>(null);

  function showFlash(msg: string) { setFlash(msg); setTimeout(() => setFlash(""), 3500); }

  /* ── List: a newer request replaces the one under way ── */
  const pending = useRef<AbortController | null>(null);
  const timer   = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => { clearTimeout(timer.current); pending.current?.abort(); }, []);

  const load = useCallback(async (v: View) => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setListError("");
    const params = new URLSearchParams({ limit: String(LIMIT), offset: String(v.offset) });
    if (v.q) params.set("q", v.q);
    if (v.tab === "stock" && v.filter !== "all") params.set("filter", v.filter);
    try {
      const res  = await fetch(`/api/admin/stock-boutique${v.tab === "entrees" ? "/entrees" : ""}?${params}`, { signal: controller.signal });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      setTotal(data.total);
      if (v.tab === "entrees") setEntrees(data.items);
      else { setItems(data.items); setStats(data.stats); setJours(data.jours); setMovements(data.movements); }
    } catch {
      if (controller.signal.aborted) return;
      setListError(LOAD_ERROR);
    }
    setLoading(false);
  }, []);

  /** Any change but the page number goes back to the first page. */
  function show(patch: Partial<View>, delay = 0) {
    const next = { ...view, offset: 0, ...patch };
    setView(next);
    setLoading(true); // hides the rows of the previous view straight away
    pending.current?.abort();
    clearTimeout(timer.current);
    timer.current = setTimeout(() => load(next), delay);
  }

  /* ── Withdrawal ── */
  async function openRetrait(product: BoutiqueStockItem | null = null) {
    setRetrait({ products: null, product, search: "", qty: "1", motif: MOTIFS[0], ref: "", saving: false, error: "" });
    try {
      const res = await fetch("/api/admin/stock-boutique?limit=500&filter=disponible");
      if (!res.ok) throw new Error(String(res.status));
      const data: { items: BoutiqueStockItem[] } = await res.json();
      setRetrait(r => r && { ...r, products: data.items.filter(canWithdraw) });
    } catch {
      setRetrait(r => r && { ...r, products: [], error: "La liste des produits n'a pas pu être chargée." });
    }
  }

  const closeRetrait = useCallback(() => setRetrait(r => (r?.saving ? r : null)), []);
  const isOpen = retrait !== null;
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeRetrait(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen, closeRetrait]);

  const qty      = Number(retrait?.qty);
  const validQty = Number.isInteger(qty) && qty > 0;
  const tooMany  = !!retrait?.product && qty > retrait.product.quantite;

  async function submitRetrait(e: React.FormEvent) {
    e.preventDefault();
    if (!retrait?.product || !validQty || tooMany || retrait.saving) return;
    setRetrait({ ...retrait, saving: true, error: "" });
    let error = "Erreur réseau : vérifiez le stock avant de recommencer.";
    try {
      const res = await fetch("/api/admin/stock-boutique/mouvement", {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          produit_id: retrait.product.produit_id, type: "retrait", quantite: qty,
          motif: retrait.motif, ref_commande: retrait.ref.trim() || undefined,
        }),
      });
      if (res.ok) {
        setRetrait(null);
        showFlash(`Retrait de ${units(qty)} enregistré ✓`);
        load(view);
        return;
      }
      const data = await res.json().catch(() => ({}));
      error = data.error ?? "Le retrait n'a pas été enregistré.";
    } catch { /* network error: message above */ }
    setRetrait(r => r && { ...r, saving: false, error });
  }

  const matches = (retrait?.products ?? []).filter(p => {
    const q = normalize(retrait?.search.trim() ?? "");
    return normalize(p.nom).includes(q) || normalize(p.reference).includes(q);
  });

  const isStock     = view.tab === "stock";
  const filtered    = view.q !== "" || (isStock && view.filter !== "all");
  const empty       = isStock ? items.length === 0 : entrees.length === 0;
  const totalPages  = Math.ceil(total / LIMIT);
  const pageButton  = "w-10 h-10 inline-flex items-center justify-center rounded-[10px] bg-slate-200/70 text-slate-700 hover:bg-slate-200 disabled:opacity-40 transition-colors";
  const label       = "block mb-1.5 text-sm font-semibold text-slate-700";
  const alertBox    = "flex items-center gap-2 px-4 py-3 bg-red-100 rounded-[10px] text-red-800 text-sm";

  return (
    <div className="space-y-5">
      {flash && (
        <div role="status" className="fixed top-4 right-4 z-50 bg-emerald-800 text-white px-5 py-3 rounded-[12px] shadow-lg text-sm font-semibold">{flash}</div>
      )}

      <PageHeader
        title="Stock boutique"
        searchValue={view.q}
        onSearchChange={q => show({ q }, 250)}
        onSearch={e => { e.preventDefault(); show({}); }}
        searchPlaceholder="Nom ou référence"
        extra={<Link href="/admin/stock-boutique/etiquettes" className="h-10 px-4 inline-flex items-center gap-2 bg-slate-200/70 text-slate-700 text-sm font-semibold hover:bg-slate-200 transition-colors"><QrCode className="w-4 h-4" /> Étiquettes</Link>}
        ctaLabel="Retrait"
        ctaIcon={ArrowDownLeft}
        onCtaClick={canAjustement ? () => openRetrait() : undefined}
      />

      <StockBoutiqueStats stats={stats} jours={jours} onFilter={filter => show({ tab: "stock", q: "", filter })} />

      {/* ── View and filter ── */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Affichage" className="h-10 p-1 inline-flex rounded-[10px] bg-slate-200/70 text-sm">
            {([["stock", "Stock"], ["entrees", "Entrées"]] as const).map(([tab, name]) => (
              <button key={tab} type="button" aria-pressed={view.tab === tab} onClick={() => view.tab !== tab && show({ tab })}
                className={`px-3.5 rounded-[8px] font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${view.tab === tab ? "bg-white text-emerald-800 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}>
                {name}
              </button>
            ))}
          </div>
          {isStock && (
            <Select aria-label="Niveau de stock" value={view.filter} onChange={e => show({ filter: e.target.value as Filter })}>
              <option value="all">Tous les stocks</option>
              <option value="faible">Stock faible ({stats.stock_faible})</option>
              <option value="epuise">Épuisés ({stats.epuises})</option>
            </Select>
          )}
        </div>
        {filtered && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
            {!loading && !listError && <p role="status"><strong className="text-slate-900">{total}</strong> résultat{total > 1 ? "s" : ""}</p>}
            <button type="button" onClick={() => show({ q: "", filter: "all" })} className="h-8 px-2 font-semibold text-slate-500 underline underline-offset-2 hover:text-slate-800">Effacer</button>
          </div>
        )}
      </div>

      {listError && (
        <p role="alert" className={alertBox}>
          <AlertTriangle className="w-4 h-4 shrink-0" /> {listError}
          <button type="button" onClick={() => load(view)} className="ml-auto shrink-0 font-semibold underline underline-offset-2">Réessayer</button>
        </p>
      )}

      {/* ── List ── */}
      {loading || (empty && !listError) ? (
        <div className="bg-white rounded-[12px] shadow-sm py-20 flex flex-col items-center gap-3 text-slate-500">
          {loading
            ? <><Loader2 className="w-8 h-8 animate-spin" /><p className="text-sm font-semibold">Chargement…</p></>
            : <><Package className="w-10 h-10 opacity-30" /><p className="font-semibold">{isStock ? "Aucun produit trouvé" : "Aucune entrée trouvée"}</p></>}
        </div>
      ) : !listError && (
        <>
          {isStock ? <StockBoutiqueTable items={items} onWithdraw={canAjustement ? openRetrait : undefined} /> : <EntreesTable entrees={entrees} />}
          {totalPages > 1 && (
            <div className="flex items-center justify-between">
              <p className="text-sm text-slate-600">Page {view.offset / LIMIT + 1} sur {totalPages} · {total} résultats</p>
              <div className="flex gap-2">
                <button type="button" aria-label="Page précédente" disabled={view.offset === 0} onClick={() => show({ offset: view.offset - LIMIT })} className={pageButton}><ChevronLeft className="w-4 h-4" /></button>
                <button type="button" aria-label="Page suivante" disabled={view.offset + LIMIT >= total} onClick={() => show({ offset: view.offset + LIMIT })} className={pageButton}><ChevronRight className="w-4 h-4" /></button>
              </div>
            </div>
          )}
        </>
      )}

      {/* ── Latest movements ── */}
      {isStock && movements.length > 0 && (
        <section className="bg-white rounded-[12px] shadow-sm px-4 py-3.5">
          <h2 className="mb-2 text-sm font-bold text-slate-900">Mouvements récents</h2>
          <ul className="divide-y divide-slate-100">
            {movements.map(m => {
              const when = moment(m.created_at), q = quantity(m);
              return (
                <li key={m.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 break-words leading-snug">{m.nom_produit}</p>
                    <p className="mt-0.5 text-xs text-slate-600 break-words">
                      {[m.type === "retrait" ? "Retrait" : "", m.motif, m.ref_commande, `${when.jour} ${when.heure}`, m.admin_nom].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <span className={`shrink-0 font-bold tabular-nums ${q.color}`}>{q.label}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* ── Withdrawal window ── */}
      {retrait && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-900/50" onClick={closeRetrait} />
          <form onSubmit={submitRetrait} role="dialog" aria-modal="true" aria-labelledby="retrait-stock"
            className="relative bg-white rounded-[12px] shadow-xl w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-4 border-b border-slate-200">
              <div className="min-w-0">
                <h3 id="retrait-stock" className="font-bold text-slate-900 text-lg">Retirer du stock</h3>
                <p className="mt-0.5 text-sm text-slate-600">Retour client ou produit retiré de la vente</p>
              </div>
              <button type="button" aria-label="Fermer" onClick={closeRetrait} className="w-10 h-10 -mt-1.5 -mr-2 shrink-0 inline-flex items-center justify-center rounded-[10px] hover:bg-slate-100 text-slate-600 transition-colors"><X className="w-5 h-5" /></button>
            </div>

            <div className="p-5 space-y-5">
              {retrait.product ? (
                <div className="flex items-center justify-between gap-3 p-3 rounded-[10px] bg-slate-100">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 text-sm break-words leading-snug">{retrait.product.nom}</p>
                    <p className="mt-0.5 text-xs text-slate-600">{retrait.product.reference} · {units(retrait.product.quantite)} en stock</p>
                  </div>
                  <button type="button" onClick={() => setRetrait({ ...retrait, product: null })} className="shrink-0 text-sm font-semibold text-slate-600 underline underline-offset-2 hover:text-slate-900">Changer</button>
                </div>
              ) : (
                <div>
                  <label htmlFor="retrait-produit" className={label}>Produit</label>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 pointer-events-none" />
                    <input id="retrait-produit" type="text" autoFocus autoComplete="off" value={retrait.search} placeholder="Nom ou référence"
                      onChange={e => setRetrait({ ...retrait, search: e.target.value })} className={`${FIELD} w-full pl-9 max-sm:text-base`} />
                  </div>
                  <div className="mt-2 max-h-56 overflow-y-auto rounded-[10px] bg-slate-50">
                    {retrait.products === null
                      ? <p className="flex items-center gap-2 p-3 text-sm text-slate-600"><Loader2 className="w-4 h-4 animate-spin" /> Chargement…</p>
                      : matches.length === 0
                        ? <p className="p-3 text-sm text-slate-600">Aucun produit en stock à ce nom. Les variantes et les produits externes ne se retirent pas ici.</p>
                        : matches.map(p => (
                          <button key={p.produit_id} type="button" onClick={() => setRetrait({ ...retrait, product: p })}
                            className="w-full flex items-center justify-between gap-3 px-3 py-2.5 text-left text-sm hover:bg-emerald-100 focus:outline-none focus-visible:bg-emerald-100">
                            <span className="min-w-0"><span className="block font-semibold text-slate-900 break-words leading-snug">{p.nom}</span><span className="text-xs text-slate-600">{p.reference}</span></span>
                            <span className="shrink-0 font-bold text-slate-900 tabular-nums">{p.quantite}</span>
                          </button>
                        ))}
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="retrait-quantite" className={label}>Quantité</label>
                <input id="retrait-quantite" type="number" inputMode="numeric" min={1} step={1} value={retrait.qty}
                  onChange={e => setRetrait({ ...retrait, qty: e.target.value })} aria-describedby="retrait-reste" className={`${FIELD} w-full max-sm:text-base`} />
                <p id="retrait-reste" aria-live="polite" className={`mt-1.5 text-sm ${tooMany ? "font-semibold text-red-700" : "text-slate-600"}`}>
                  {retrait.product && (tooMany ? `Il n'y a que ${units(retrait.product.quantite)} en stock.`
                    : validQty ? `Il restera ${units(retrait.product.quantite - qty)}.` : "Indiquez une quantité entière.")}
                </p>
              </div>

              <div>
                <label htmlFor="retrait-motif" className={label}>Motif</label>
                <Select id="retrait-motif" value={retrait.motif} onChange={e => setRetrait({ ...retrait, motif: e.target.value })} className="w-full">
                  {MOTIFS.map(m => <option key={m} value={m}>{m}</option>)}
                </Select>
              </div>

              <div>
                <label htmlFor="retrait-ref" className={label}>Référence de commande <span className="font-normal text-slate-500">(facultatif)</span></label>
                <input id="retrait-ref" type="text" value={retrait.ref} onChange={e => setRetrait({ ...retrait, ref: e.target.value })} className={`${FIELD} w-full max-sm:text-base`} />
              </div>

              {retrait.error && <p role="alert" className={alertBox}><AlertTriangle className="w-4 h-4 shrink-0" /> {retrait.error}</p>}

              <div className="flex gap-2">
                <button type="submit" disabled={!retrait.product || !validQty || tooMany || retrait.saving}
                  className={`${CONTROL} h-11 flex-1 inline-flex items-center justify-center gap-2 bg-emerald-800 text-white font-semibold hover:bg-emerald-900 disabled:opacity-50`}>
                  {retrait.saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Retirer
                </button>
                <button type="button" onClick={closeRetrait} disabled={retrait.saving} className={`${FIELD} h-11 font-semibold`}>Annuler</button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function EntreesTable({ entrees }: { entrees: Entree[] }) {
  const cell = "px-2.5 2xl:px-4 py-3 align-top", second = "mt-0.5 text-[13px] text-slate-600";
  return (
    <>
      <div className="xl:hidden grid md:grid-cols-2 gap-2">
        {entrees.map(e => {
          const when = moment(e.created_at);
          return (
            <div key={e.id} className="min-w-0 bg-white rounded-[12px] shadow-sm p-3.5">
              <p className="text-xs text-slate-600">{when.jour} {when.heure} · {e.reference}</p>
              <div className="mt-2 flex items-baseline justify-between gap-3">
                <span className="min-w-0 break-words leading-snug font-semibold text-slate-900">{e.nom_produit}</span>
                <span className="shrink-0 text-lg font-bold text-emerald-700 tabular-nums">+ {e.quantite}</span>
              </div>
              <p className="mt-0.5 text-xs text-slate-600 break-words">{[e.motif, e.ref_commande].filter(Boolean).join(" · ")}</p>
            </div>
          );
        })}
      </div>

      <div className="hidden xl:block bg-white rounded-[12px] shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-200/70 text-slate-700">
            <tr>
              {["Date", "Produit", "Quantité", "Motif"].map(h => (
                <th key={h} scope="col" className={`px-2.5 2xl:px-4 py-3 text-[13px] font-semibold whitespace-nowrap ${h === "Quantité" ? "text-right" : "text-left"}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {entrees.map(e => {
              const when = moment(e.created_at);
              return (
                <tr key={e.id} className="hover:bg-slate-50 transition-colors">
                  <td className={`${cell} whitespace-nowrap`}><p className="font-medium text-slate-900">{when.jour}</p><p className={second}>{when.heure}</p></td>
                  <td className={cell}><p className="font-semibold text-slate-900 break-words leading-snug">{e.nom_produit}</p><p className={second}>{e.reference}</p></td>
                  <td className={`${cell} text-right text-base font-bold text-emerald-700 tabular-nums whitespace-nowrap`}>+ {e.quantite}</td>
                  <td className={cell}><p className="text-slate-700">{e.motif ?? "—"}</p><p className={second}>{e.ref_commande}</p></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
