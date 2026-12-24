"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, FilePlus, Minus, PenLine, Plus, Printer, Search, ShoppingCart, Trash2, X } from "lucide-react";
import PageHeader from "@/components/admin/PageHeader";
import ProformaDocPrint from "@/components/admin/ProformaDocPrint";
import type { ProformaItem } from "@/components/admin/ProformaDocPrint";
import type { BoutiqueStockItem, Devis } from "@/lib/admin-db";
import { trouverProduit } from "@/lib/vente-brouillon";
import Fenetre, { Boutons, Chargement, Confirmation, Erreur, Flash } from "@/components/admin/Fenetre";
import Pagination from "@/components/admin/Pagination";
import RowMenu, { ICON_BUTTON } from "@/components/admin/RowMenu";
import { AMBER, GREEN, GREY, RED } from "@/components/admin/VentesTable";
import { AREA, CARD, EMPTY, INPUT, LABEL, SECONDARY, TD, TH, TH_END, THEAD } from "@/components/admin/ui";

/* ── Types ── */
interface ModalItem {
  key: string;
  produit_id: number; // 0 for a product outside the catalogue
  variant_id?: number;
  nom: string;
  reference: string;
  qty: number;
  prix: number;
  total: number;
  stock: number | null; // null when the shop does not count it
}

interface ModalState {
  client_nom: string;
  client_tel: string;
  remise: number;
  valide_jusqu: string;
  note: string;
  items: ModalItem[];
}

const STATUT_CFG: Record<string, { label: string; color: string }> = {
  brouillon: { label: "Brouillon", color: GREY },
  envoye:    { label: "Envoyé",    color: GREY },
  accepte:   { label: "Accepté",   color: GREEN },
  refuse:    { label: "Refusé",    color: RED },
  expire:    { label: "Expiré",    color: AMBER },
};

const LIMIT = 25;
const TODAY = new Date().toISOString().slice(0, 10);
const IN30  = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);

function emptyModal(): ModalState {
  return { client_nom: "", client_tel: "", remise: 0, valide_jusqu: IN30, note: "", items: [] };
}

function parseItems(raw: string | unknown[]): ProformaItem[] {
  try {
    const arr = typeof raw === "string" ? JSON.parse(raw) : raw;
    return (arr as Record<string, unknown>[]).map(i => ({
      nom:       String(i.nom ?? ""),
      reference: String(i.reference ?? ""),
      qty:       Number(i.qty ?? 1),
      prix:      Number(i.prix ?? 0),
      total:     Number(i.total ?? 0),
    }));
  } catch { return []; }
}

const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

function fmt(n: number) { return new Intl.NumberFormat("fr-FR").format(n); }
function fmtDate(d: string) {
  return new Date(d).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

/* ══════════════════════════════════════════════════════════════════════ */
export default function ProformaManager({ initialDevis, initialTotal, canSell = false }: {
  initialDevis: Devis[];
  initialTotal: number;
  canSell?:     boolean;
}) {
  const router = useRouter();
  const [devis,    setDevis]    = useState<Devis[]>(initialDevis);
  const [total,    setTotal]    = useState(initialTotal);
  const [offset,   setOffset]   = useState(0);
  const [search,   setSearch]   = useState("");
  const [loading,  setLoading]  = useState(false);
  const [flash,    setFlash]    = useState({ message: "", error: false });
  const [toDelete, setToDelete] = useState<Devis | null>(null);
  const [error,    setError]    = useState(""); // creation error, shown in the modal
  const [modal,    setModal]    = useState<ModalState | null>(null);
  const [saving,   setSaving]   = useState(false);
  const [printDoc, setPrintDoc] = useState<Devis | null>(null);

  /* stock autocomplete */
  const [catalogue,    setCatalogue]    = useState<BoutiqueStockItem[]>([]);
  const [catalogueState, setCatalogueState] = useState<"loading" | "ready" | "failed">("loading");
  const [prodSearch,   setProdSearch]   = useState("");
  const [showDropdown, setShowDropdown] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);

  /* ── Flash ── */
  function showFlash(message: string, error = false) {
    setFlash({ message, error });
    setTimeout(() => setFlash({ message: "", error: false }), error ? 5000 : 2500);
  }

  useEffect(() => {
    const onPointer = (e: PointerEvent) => { if (!searchRef.current?.contains(e.target as Node)) setShowDropdown(false); };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, []);

  /* ── Fetch list ── */
  const fetchDevis = useCallback(async (q = "", off = 0) => {
    setLoading(true);
    const params = new URLSearchParams({ limit: String(LIMIT), offset: String(off) });
    if (q) params.set("q", q);
    const res = await fetch(`/api/admin/ventes/devis?${params}`);
    if (res.ok) {
      const data = await res.json();
      setDevis(data.items ?? []);
      setTotal(data.total ?? 0);
    }
    setLoading(false);
  }, []);

  function applySearch(q: string) { setSearch(q); setOffset(0); fetchDevis(q, 0); }
  function paginate(off: number)  { setOffset(off); fetchDevis(search, off); }

  /* ── Load every product, sold out or not ── */
  async function loadCatalogue() {
    setCatalogueState("loading");
    try {
      const items: BoutiqueStockItem[] = [];
      for (let total = 1; items.length < total;) {
        const res = await fetch(`/api/admin/stock-boutique?limit=500&offset=${items.length}`);
        if (!res.ok) throw new Error();
        const page = await res.json();
        if (!page.items?.length) break;
        items.push(...page.items);
        total = page.total;
      }
      setCatalogue(items);
      setCatalogueState("ready");
    } catch {
      setCatalogueState("failed");
    }
  }

  function openModal() {
    setError("");
    setProdSearch("");
    setModal(emptyModal());
    loadCatalogue();
  }

  /* ── Add a product of the catalogue ── */
  function addProduct(p: BoutiqueStockItem) {
    setModal(m => {
      if (!m) return m;
      const same = m.items.find(i => i.produit_id === p.produit_id && i.variant_id === p.variant_id);
      if (same) {
        return { ...m, items: m.items.map(i => i === same ? { ...i, qty: i.qty + 1, total: (i.qty + 1) * i.prix } : i) };
      }
      return {
        ...m,
        items: [...m.items, {
          key: crypto.randomUUID(), produit_id: p.produit_id, variant_id: p.variant_id, nom: p.nom, reference: p.reference,
          qty: 1, prix: p.prix_unitaire, total: p.prix_unitaire, stock: p.externe ? null : p.quantite,
        }],
      };
    });
    setProdSearch("");
    setShowDropdown(false);
  }

  /* ── Add a product that is not in the catalogue ── */
  function addFreeProduct(nom = "") {
    setModal(m => m ? {
      ...m,
      items: [...m.items, { key: crypto.randomUUID(), produit_id: 0, nom, reference: "", qty: 1, prix: 0, total: 0, stock: null }],
    } : m);
    setProdSearch("");
    setShowDropdown(false);
  }

  function updateItem(key: string, field: string, value: string | number) {
    setModal(m => {
      if (!m) return m;
      return {
        ...m,
        items: m.items.map(i => {
          if (i.key !== key) return i;
          const updated = { ...i, [field]: value };
          updated.total = updated.qty * updated.prix;
          return updated;
        }),
      };
    });
  }

  function removeItem(key: string) {
    setModal(m => m ? { ...m, items: m.items.filter(i => i.key !== key) } : m);
  }

  function calcTotals(items: ModalItem[], remise: number) {
    const sous = items.reduce((s, i) => s + i.total, 0);
    return { sous_total: sous, total: Math.max(0, sous - remise) };
  }

  /** Sends a change and returns the error message, or null when it is saved. */
  async function send(url: string, method: string, body?: unknown): Promise<string | null> {
    try {
      const res = await fetch(url, {
        method,
        ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      });
      if (res.ok) return null;
      const data = await res.json().catch(() => ({}));
      return data.error ?? "Erreur serveur, réessayez.";
    } catch {
      return "Erreur réseau, réessayez.";
    }
  }

  /* ── Save ── */
  async function saveDevis() {
    if (!modal) return;
    if (modal.items.length === 0) { setError("Ajoutez au moins un article."); return; }
    const libres = modal.items.filter(i => !i.produit_id);
    if (libres.some(i => !i.nom.trim())) { setError("Donnez un nom à chaque produit hors stock."); return; }
    const sansPrix = modal.items.find(i => !(i.prix > 0));
    if (sansPrix) { setError(`Saisissez le prix de « ${sansPrix.nom.trim()} ».`); return; }
    if (!modal.client_nom.trim()) { setError("Le nom du client est requis."); return; }
    setSaving(true);
    setError("");
    const body = {
      client_nom:   modal.client_nom.trim(),
      client_tel:   modal.client_tel.trim() || undefined,
      items:         modal.items.map(i => ({ produit_id: i.produit_id, variant_id: i.variant_id, nom: i.nom, reference: i.reference, qty: i.qty, prix: i.prix })),
      remise:        modal.remise,
      valide_jusqu:  modal.valide_jusqu || undefined,
      note:          modal.note.trim() || undefined,
    };
    const failure = await send("/api/admin/ventes/devis", "POST", body);
    if (failure) {
      setError(failure);
    } else {
      setModal(null);
      showFlash("Proforma créé ✓");
      fetchDevis(search, 0);
      setOffset(0);
    }
    setSaving(false);
  }

  /* ── Delete ── */
  async function deleteDevis(id: number): Promise<string | null> {
    const failure = await send(`/api/admin/ventes/devis/${id}`, "DELETE");
    if (failure) return failure;
    setToDelete(null);
    showFlash("Supprimé ✓");
    fetchDevis(search, offset);
    return null;
  }

  /* ── Update statut ── */
  async function changeStatut(id: number, statut: Devis["statut"]) {
    const failure = await send(`/api/admin/ventes/devis/${id}`, "PATCH", { statut });
    if (failure) { showFlash(failure, true); return; }
    setDevis(prev => prev.map(d => d.id === id ? { ...d, statut } : d));
  }

  const query    = normalize(prodSearch.trim());
  const filtered = query ? catalogue.filter(p => normalize(p.nom).includes(query) || normalize(p.reference).includes(query)).slice(0, 12) : [];

  function onSearchKey(e: React.KeyboardEvent) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    // Only an unmistakable match is added: anything else is chosen in the list
    const exact = trouverProduit(catalogue, prodSearch) ?? (filtered.length === 1 ? filtered[0] : null);
    if (exact) addProduct(exact);
  }

  const money  = (n: number) => `${fmt(n)} FCFA`;
  const totals = modal && calcTotals(modal.items, modal.remise);
  const update = (patch: Partial<ModalState>) => setModal(m => m ? { ...m, ...patch } : m);

  // Once sold, the status follows the sale
  const statutSelect = (d: Devis) => d.facture_id ? (
    <Link href={`/admin/ventes/${d.facture_id}`} className={`inline-flex h-9 px-2 items-center rounded-[8px] text-xs font-semibold hover:underline ${GREEN}`}>Vendu</Link>
  ) : (
    <select aria-label={`Statut de ${d.reference}`} value={d.statut} onChange={e => changeStatut(d.id, e.target.value as Devis["statut"])}
      className={`h-9 px-2 rounded-[8px] text-xs font-semibold cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${(STATUT_CFG[d.statut] ?? STATUT_CFG.brouillon).color}`}>
      {Object.entries(STATUT_CFG).map(([v, c]) => <option key={v} value={v}>{c.label}</option>)}
    </select>
  );
  const actions = (d: Devis) => (
    <div className="flex items-center justify-end gap-0.5">
      <button type="button" onClick={() => setPrintDoc(d)} aria-label={`Imprimer ${d.reference}`} title="Imprimer" className={ICON_BUTTON}><Printer className="w-4 h-4" /></button>
      <RowMenu name={d.reference} overline={d.reference} title={d.client_nom} amount={money(d.total)}
        actions={[
          ...(d.facture_id ? [{ label: "Voir la vente", icon: Eye, run: () => router.push(`/admin/ventes/${d.facture_id}`) }]
            : canSell ? [{ label: "Vendre", icon: ShoppingCart, run: () => router.push(`/admin/ventes/nouvelle?proforma=${d.id}`) }] : []),
          { label: "Supprimer", icon: Trash2, run: () => setToDelete(d), danger: true },
        ]} />
    </div>
  );

  /* ══════════════════════ RENDER ══════════════════════ */
  return (
    <div className="space-y-5">
      <Flash message={flash.message} error={flash.error} />

      <PageHeader title="Proforma" searchValue={search} onSearchChange={applySearch} onSearch={e => { e.preventDefault(); applySearch(search); }}
        searchPlaceholder="Client, réf." ctaLabel="Nouveau proforma" ctaShortLabel="Proforma" onCtaClick={openModal} />

      {devis.length === 0 ? (
        loading ? <Chargement /> : (
          <div className={EMPTY}><FilePlus className="w-10 h-10 opacity-30" /><p className="font-semibold">Aucun proforma</p></div>
        )
      ) : (
        <div className="space-y-4">
          <div inert={loading} aria-busy={loading} className={`transition-opacity ${loading ? "opacity-50" : ""}`}>
            {/* ── Phones and tablets ── */}
            <div className="lg:hidden grid md:grid-cols-2 gap-2">
              {devis.map(d => (
                <div key={d.id} className={`${CARD} min-w-0 p-3.5`}>
                  <p className="text-xs text-slate-600"><span className="font-semibold text-slate-900">{d.reference}</span>{d.valide_jusqu && ` · valable jusqu'au ${fmtDate(d.valide_jusqu)}`}</p>
                  <div className="mt-1 flex items-baseline justify-between gap-3">
                    <span className="min-w-0 font-semibold text-slate-900 leading-snug break-words">{d.client_nom}</span>
                    <span className="shrink-0 text-lg font-bold text-slate-900 tabular-nums">{money(d.total)}</span>
                  </div>
                  {d.client_tel && <p className="text-sm text-slate-600">{d.client_tel}</p>}
                  <div className="mt-1.5 flex items-center justify-between gap-2">{statutSelect(d)}<span className="-mr-2">{actions(d)}</span></div>
                </div>
              ))}
            </div>

            {/* ── Desktop ── */}
            <div className={`hidden lg:block ${CARD} overflow-x-auto`}>
              <table className="w-full text-sm">
                <thead className={THEAD}>
                  <tr>
                    <th scope="col" className={TH}>Référence</th>
                    <th scope="col" className={TH}>Client</th>
                    <th scope="col" className={TH_END}>Total</th>
                    <th scope="col" className={TH}>Validité</th>
                    <th scope="col" className={TH}>Statut</th>
                    <th scope="col" className={TH_END}>Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {devis.map(d => (
                    <tr key={d.id} className="hover:bg-slate-50 transition-colors">
                      <td className={`${TD} font-semibold text-slate-900 whitespace-nowrap`}>{d.reference}</td>
                      <td className={TD}><p className="font-semibold text-slate-900 break-words">{d.client_nom}</p>{d.client_tel && <p className="mt-0.5 text-[13px] text-slate-600">{d.client_tel}</p>}</td>
                      <td className={`${TD} text-right font-bold text-slate-900 tabular-nums whitespace-nowrap`}>{money(d.total)}</td>
                      <td className={`${TD} text-slate-600`}>{d.valide_jusqu ? fmtDate(d.valide_jusqu) : "—"}</td>
                      <td className={TD}>{statutSelect(d)}</td>
                      <td className="px-2 py-2">{actions(d)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <Pagination offset={offset} limit={LIMIT} total={total} label="proformas" loading={loading} onChange={paginate} />
        </div>
      )}

      {/* ── Creation window ── */}
      {modal && totals && (
        <Fenetre title="Nouveau proforma" wide busy={saving} onClose={() => setModal(null)}>
          <form onSubmit={e => { e.preventDefault(); if (!saving) saveDevis(); }} className="space-y-5">
            <div className="grid sm:grid-cols-2 gap-5">
              <div className="min-w-0">
                <p className={LABEL}>Articles</p>
                <div className="relative" ref={searchRef}>
                  <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 pointer-events-none" />
                  <input type="text" aria-label="Ajouter un produit" placeholder={catalogueState === "loading" ? "Chargement des produits…" : "Chercher un produit"} autoComplete="off" value={prodSearch}
                    onChange={e => { setProdSearch(e.target.value); setShowDropdown(true); }} onFocus={() => setShowDropdown(true)}
                    onKeyDown={onSearchKey} className={`${INPUT} pl-10`} />
                  {showDropdown && query && (
                    <div className="absolute inset-x-0 top-full mt-1 p-1.5 bg-white rounded-[12px] shadow-xl z-20 max-h-72 overflow-y-auto">
                      {filtered.map(p => (
                        <button key={`${p.produit_id}-${p.variant_id ?? 0}`} type="button" onClick={() => addProduct(p)}
                          className="w-full px-3 py-2.5 flex items-start justify-between gap-3 rounded-[10px] text-left text-sm hover:bg-slate-100 focus:outline-none focus-visible:bg-slate-100 transition-colors">
                          <span className="min-w-0"><span className="block font-semibold text-slate-900 break-words leading-snug">{p.nom}</span><span className="block text-[13px] text-slate-600">{p.reference}</span></span>
                          <span className="shrink-0 text-right">
                            <span className="block font-semibold text-slate-900 tabular-nums">{money(p.prix_unitaire)}</span>
                            <span className={`block text-[13px] ${p.quantite > 0 ? "text-slate-600" : "text-amber-800"}`}>{p.externe ? "Chez le fournisseur" : p.quantite > 0 ? `${p.quantite} en stock` : "Épuisé"}</span>
                          </span>
                        </button>
                      ))}
                      <button type="button" onClick={() => addFreeProduct(prodSearch.trim())}
                        className="w-full px-3 py-2.5 flex items-start gap-2.5 rounded-[10px] text-left text-sm font-semibold text-emerald-800 hover:bg-emerald-50 focus:outline-none focus-visible:bg-emerald-50 transition-colors">
                        <PenLine className="w-4 h-4 mt-0.5 shrink-0" /><span className="min-w-0 break-words">Ajouter « {prodSearch.trim()} » hors stock</span>
                      </button>
                    </div>
                  )}
                </div>
                {catalogueState === "failed" && (
                  <p role="alert" className="mt-2 flex items-center justify-between gap-3 px-3 py-2 bg-red-100 rounded-[10px] text-red-800 text-sm">
                    Les produits n&apos;ont pas pu être chargés.
                    <button type="button" onClick={loadCatalogue} className="py-1 font-semibold underline">Réessayer</button>
                  </p>
                )}
                <button type="button" onClick={() => addFreeProduct()} className={`${SECONDARY} w-full mt-2`}><PenLine className="w-4 h-4" /> Ajouter un produit hors stock</button>

                {modal.items.length > 0 && (
                  <ul className="mt-2 divide-y divide-slate-200">
                    {modal.items.map(item => (
                      <li key={item.key} className="py-3 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          {!item.produit_id
                            ? <input type="text" aria-label="Nom du produit" placeholder="Nom du produit" maxLength={255} autoFocus={!item.nom} value={item.nom} onChange={e => updateItem(item.key, "nom", e.target.value)} className={INPUT} />
                            : <p className="min-w-0 py-2 text-sm font-semibold text-slate-900 break-words leading-snug">{item.nom}</p>}
                          <button type="button" aria-label={`Retirer ${item.nom || "le produit hors stock"}`} onClick={() => removeItem(item.key)} className={ICON_BUTTON}><X className="w-4 h-4 shrink-0" /></button>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="shrink-0 flex items-center rounded-[10px] bg-slate-200/70">
                            <button type="button" aria-label="Un de moins" disabled={item.qty <= 1} onClick={() => updateItem(item.key, "qty", Math.max(1, item.qty - 1))} className="w-10 h-11 inline-flex items-center justify-center text-slate-700 disabled:opacity-40"><Minus className="w-4 h-4" /></button>
                            <input type="number" inputMode="numeric" min={1} aria-label="Quantité" value={item.qty} onFocus={e => e.target.select()}
                              onChange={e => updateItem(item.key, "qty", Math.max(1, parseInt(e.target.value, 10) || 1))}
                              className="w-11 h-11 bg-transparent text-center text-base font-bold tabular-nums rounded-[8px] focus:outline-none focus:ring-2 focus:ring-emerald-600 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" />
                            <button type="button" aria-label="Un de plus" onClick={() => updateItem(item.key, "qty", item.qty + 1)} className="w-10 h-11 inline-flex items-center justify-center text-slate-700 disabled:opacity-40"><Plus className="w-4 h-4" /></button>
                          </div>
                          <input type="number" inputMode="numeric" min={0} aria-label="Prix unitaire (FCFA)" title="Prix unitaire (FCFA)" placeholder="Prix unitaire" value={item.prix || ""} onChange={e => updateItem(item.key, "prix", Math.max(0, Number(e.target.value)))} className={`${INPUT} min-w-0`} />
                        </div>
                        <p className="flex items-baseline justify-between gap-3 text-[13px] text-amber-800">
                          <span>{!item.produit_id ? "Hors stock" : item.stock === null ? "" : item.stock <= 0 ? "Épuisé en boutique" : item.stock < item.qty ? `${item.stock} seulement en stock` : ""}</span>
                          <span className="text-sm font-bold text-slate-900 tabular-nums">{money(item.total)}</span>
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="space-y-4">
                <label className={LABEL}>Client
                  <input type="text" placeholder="Nom du client" value={modal.client_nom} onChange={e => update({ client_nom: e.target.value })} className={`${INPUT} mt-1.5 font-normal`} />
                </label>
                <label className={LABEL}>Téléphone
                  <input type="tel" placeholder="Facultatif" value={modal.client_tel} onChange={e => update({ client_tel: e.target.value })} className={`${INPUT} mt-1.5 font-normal`} />
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label className={`${LABEL} min-w-0`}>Remise (FCFA)
                    <input type="number" inputMode="numeric" min={0} value={modal.remise} onChange={e => update({ remise: Number(e.target.value) })} className={`${INPUT} mt-1.5 font-normal`} />
                  </label>
                  <label className={`${LABEL} min-w-0`}>Valable jusqu&apos;au
                    <input type="date" min={TODAY} value={modal.valide_jusqu} onChange={e => update({ valide_jusqu: e.target.value })} className={`${INPUT} mt-1.5 font-normal`} />
                  </label>
                </div>
                <label className={LABEL}>Note
                  <textarea rows={2} placeholder="Facultatif" value={modal.note} onChange={e => update({ note: e.target.value })} className={`${AREA} mt-1.5 font-normal`} />
                </label>
              </div>
            </div>

            <dl className="p-4 rounded-[12px] bg-emerald-800 text-white space-y-1">
              {modal.remise > 0 && (
                <>
                  <div className="flex justify-between gap-3 text-sm text-emerald-100"><dt>Sous-total</dt><dd className="tabular-nums">{money(totals.sous_total)}</dd></div>
                  <div className="flex justify-between gap-3 text-sm text-emerald-100"><dt>Remise</dt><dd className="tabular-nums">− {money(modal.remise)}</dd></div>
                </>
              )}
              <div className="flex items-baseline justify-between gap-3"><dt className="text-sm">Total</dt><dd className="text-2xl font-bold tabular-nums">{money(totals.total)}</dd></div>
            </dl>
            {error && <Erreur message={error} />}
            <Boutons label="Créer le proforma" saving={saving} onClose={() => setModal(null)} />
          </form>
        </Fenetre>
      )}

      {toDelete && (
        <Confirmation title="Supprimer ce proforma ?" subtitle={`${toDelete.reference} · ${toDelete.client_nom}`} message="Cette action est irréversible."
          actionLabel="Supprimer" danger onConfirm={() => deleteDevis(toDelete.id)} onClose={() => setToDelete(null)} />
      )}

      {/* ══ Print overlay ══ */}
      {printDoc && (() => {
        const items = parseItems(printDoc.items);
        return (
          <ProformaDocPrint
            reference={printDoc.reference}
            date={printDoc.created_at}
            client_nom={printDoc.client_nom}
            client_tel={printDoc.client_tel}
            items={items}
            sous_total={Number(printDoc.sous_total)}
            remise={Number(printDoc.remise)}
            total={Number(printDoc.total)}
            valide_jusqu={printDoc.valide_jusqu}
            note={printDoc.note}
            onClose={() => setPrintDoc(null)}
          />
        );
      })()}
    </div>
  );
}
