"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { Loader2, X, Check, AlertTriangle, CreditCard, Banknote, Smartphone, Building2, Package } from "lucide-react";
import Fenetre, { Boutons, Confirmation, Erreur, Flash, type ConfirmationProps } from "@/components/admin/Fenetre";
import PageHeader from "@/components/admin/PageHeader";
import type { Facture, Livraison } from "@/lib/admin-db";
import type { AnnulationPreview } from "@/lib/ventes";
import { formatPrice } from "@/lib/utils";
import BoutiqueDocPrint from "@/components/admin/BoutiqueDocPrint";
import { useAdminSSE } from "@/components/admin/useAdminSSE";
import Pagination from "@/components/admin/Pagination";
import VentesTable from "@/components/admin/VentesTable";
import VentesStats, { type VentesStatsData } from "@/components/admin/VentesStats";
import VentesFilterBar, { fromAddress, hasFilters, toParams } from "@/components/admin/VentesFilterBar";
import type { VentesFilters } from "@/components/admin/VentesFilterBar";
import RetourVente from "@/components/admin/RetourVente";
import { remisesOf } from "@/lib/recu";

/* ─── Types ─── */

interface Props {
  initialFactures:   Facture[];
  initialLivraisons: Livraison[];
  initialStats:      VentesStatsData;
  totalFactures:     number;
  totalLivraisons:   number;
  canCreate?:        boolean;
  canEdit?:          boolean;
  canDelete?:        boolean;
  /** Confirming a delivery also records the payment */
  canDeliver?:       boolean;
  canReturn?:        boolean;
}

/* ─── Constants ─── */
const MODES_PAIEMENT = [
  { value: "especes",           label: "Espèces",          icon: Banknote },
  { value: "mix_by_yas",        label: "Mix by Yas",       icon: CreditCard },
  { value: "moov_money",        label: "Moov Money",       icon: Smartphone },
  { value: "virement_bancaire", label: "Virement bancaire",icon: Building2 },
];

/** "tmoney" is the older name of Mix by Yas */
const modeLabel = (mode: string) =>
  MODES_PAIEMENT.find(m => m.value === (mode === "tmoney" ? "mix_by_yas" : mode))?.label ?? mode;

const FACTURE_STATUTS: { value: Facture["statut"]; label: string }[] = [
  { value: "brouillon", label: "Brouillon" },
  { value: "valide",    label: "Validé" },
];

const isPaid = (f: Facture) => f.statut === "paye" || f.statut_paiement === "paye_total" || f.statut_paiement === "paye";


const LIVRAISON_STATUTS: { value: Livraison["statut"]; label: string; color: string }[] = [
  { value: "en_attente", label: "En attente", color: "bg-slate-100 text-slate-600" },
  { value: "en_cours",   label: "En cours",   color: "bg-blue-100 text-blue-700" },
  { value: "livre",      label: "Livré",      color: "bg-emerald-100 text-emerald-700" },
  { value: "echoue",     label: "Échoué",     color: "bg-red-100 text-red-700" },
];

/* ─── Helpers ─── */
function statutBadge(statut: string, list: { value: string; label: string; color: string }[]) {
  const s = list.find(x => x.value === statut);
  return (
    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${s?.color ?? "bg-slate-100 text-slate-600"}`}>
      {s?.label ?? statut}
    </span>
  );
}

const LIMIT = 50;

/** Page number of the address (?page=3), as an offset. */
function offsetFromAddress(): number {
  const page = Number(new URLSearchParams(window.location.search).get("page"));
  return Number.isSafeInteger(page) && page > 1 ? (page - 1) * LIMIT : 0;
}

/* ══════════════════════════════════════════════════════════════════
   COMPONENT
══════════════════════════════════════════════════════════════════ */
export default function VentesManager({
  initialFactures, initialLivraisons,
  initialStats, totalFactures, totalLivraisons,
  canCreate = true, canEdit = true, canDelete = true, canDeliver = true, canReturn = false,
}: Props) {

  /* ── State principal ── */
  const [stats,      setStats]      = useState<VentesStatsData>(initialStats);
  const [factures,   setFactures]   = useState<Facture[]>(initialFactures);
  const [livraisons, setLivraisons] = useState<Livraison[]>(initialLivraisons);
  const [totals,     setTotals]     = useState({ factures: totalFactures, livraisons: totalLivraisons });
  // Page and filters are kept in the address, so that a reload or "back" finds them again (client-only component)
  const [offset,     setOffset]     = useState(offsetFromAddress);
  const [filters,    setFilters]    = useState<VentesFilters>(fromAddress);
  const [montant,    setMontant]    = useState<number | null>(null); // total of the filtered sales
  const [listError,  setListError]  = useState("");
  const lastFetch = useRef(0);
  const [loading,    setLoading]    = useState(() => offset > 0 || hasFilters(filters));
  const listRef = useRef<HTMLDivElement>(null);
  const [flash,      setFlash]      = useState("");

  /* ── Modal Modifier ── */
  type EditState = { facture: Facture; statut: string; mode_paiement: string; saving: boolean; error: string };
  const [editState,    setEditState]    = useState<EditState | null>(null);
  /* ── Annulation : preview is null while loading ── */
  type CancelState = { facture: Facture; preview: AnnulationPreview | null; saving: boolean; error: string };
  const [confirming, setConfirming] = useState<Omit<ConfirmationProps, "onClose"> | null>(null);
  const [cancelState, setCancelState] = useState<CancelState | null>(null);
  const [printFacture, setPrintFacture] = useState<Facture | null>(null);
  const [returning,    setReturning]    = useState<Facture | null>(null);

  const router = useRouter();

  function showFlash(msg: string) { setFlash(msg); setTimeout(() => setFlash(""), 3500); }

  /* ── Fetch tableau ── */
  /** Resolves to false when the list could not be loaded. */
  const fetchTab = useCallback(async (f: VentesFilters, off: number): Promise<boolean> => {
    const current = ++lastFetch.current;
    setLoading(true);
    const params = toParams(f);
    if (off) params.set("offset", String(off));
    params.set("limit", String(LIMIT));
    let error = "";
    try {
      const res  = await fetch(`/api/admin/ventes/factures?${params}`);
      const data = await res.json();
      if (current !== lastFetch.current) return true; // a newer search is running
      if (res.ok && data.items.length === 0 && data.total > 0 && off > 0) {
        // This page no longer exists (sales deleted, old address): show the last one
        const last = (Math.ceil(data.total / LIMIT) - 1) * LIMIT;
        if (last < off) { setOffset(last); return fetchTab(f, last); }
      }
      if (res.ok) {
        setFactures(data.items); setStats(data.stats); setMontant(data.montant);
        setTotals(p => ({ ...p, factures: data.total }));
      } else {
        error = data.error ?? "Erreur serveur.";
      }
    } catch {
      error = "Erreur réseau, réessayez.";
    }
    if (current !== lastFetch.current) return true;
    setListError(error);
    setLoading(false);
    return error === "";
  }, []);

  // The page is rendered with the first sales, without filters: apply those of the address
  useEffect(() => {
    const initial = fromAddress(), off = offsetFromAddress();
    if (off > 0 || hasFilters(initial)) fetchTab(initial, off);
  }, [fetchTab]);

  useEffect(() => {
    const params = toParams(filters);
    if (offset > 0) params.set("page", String(offset / LIMIT + 1));
    const query = params.toString();
    window.history.replaceState(null, "", window.location.pathname + (query ? `?${query}` : ""));
  }, [filters, offset]);

  const { subscribe } = useAdminSSE();
  useEffect(() => {
    return subscribe((e) => {
      if (e.type === "vente" || e.type === "finance") fetchTab(filters, offset);
    });
  }, [subscribe, fetchTab, filters, offset]);

  function applyFilters(f: VentesFilters) {
    setFilters(f); setOffset(0); fetchTab(f, 0);
  }
  async function paginate(off: number) {
    const before = offset;
    setOffset(off);
    listRef.current?.scrollIntoView({ block: "start" });
    // The previous sales are still displayed: so is their page number
    if (!(await fetchTab(filters, off))) setOffset(o => (o === off ? before : o));
  }

  /* ── Delete ── */
  async function deleteVente(f: Facture): Promise<string | null> {
    try {
      const res = await fetch(`/api/admin/ventes/factures/${f.id}`, { method: "DELETE" });
      if (!res.ok) return (await res.json().catch(() => ({}))).error ?? "La vente n'a pas été supprimée.";
    } catch {
      return "Erreur réseau : la vente n'a pas été supprimée.";
    }
    setConfirming(null);
    showFlash("Supprimé ✓");
    fetchTab(filters, offset);
    return null;
  }

  /* ── Annuler une vente ── */
  async function openCancel(facture: Facture) {
    setEditState(null);
    setCancelState({ facture, preview: null, saving: false, error: "" });
    let preview: AnnulationPreview | null = null;
    let error = "";
    try {
      const res  = await fetch(`/api/admin/ventes/factures/${facture.id}/annulation`);
      const data = await res.json().catch(() => ({}));
      if (res.ok) preview = data; else error = data.error ?? "Erreur serveur.";
    } catch {
      error = "Erreur réseau, réessayez.";
    }
    setCancelState(s => s?.facture.id === facture.id ? { ...s, preview, error } : s);
  }

  async function submitCancel() {
    if (!cancelState?.preview || cancelState.saving) return;
    setCancelState(s => s ? { ...s, saving: true, error: "" } : s);
    let error = "";
    try {
      const res = await fetch(`/api/admin/ventes/factures/${cancelState.facture.id}`, {
        method:  "PATCH",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({ statut: "annule" }),
      });
      if (!res.ok) error = (await res.json().catch(() => ({}))).error ?? "Erreur serveur.";
    } catch {
      error = "Erreur réseau, réessayez.";
    }
    if (error) { setCancelState(s => s ? { ...s, saving: false, error } : s); return; }
    setCancelState(null);
    showFlash("Vente annulée ✓");
    fetchTab(filters, offset);
  }

  function handlePrint(f: Facture) { setPrintFacture(f); }

  /* ── Valider livraison (site_order) ── */
  async function markDelivered(orderId: number): Promise<string | null> {
    try {
      const res = await fetch(`/api/admin/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "delivered" }),
        credentials: "include",
      });
      if (!res.ok) return (await res.json().catch(() => ({}))).error ?? "Livraison non validée. Réessayez.";
    } catch {
      return "Erreur réseau : livraison non validée.";
    }
    setConfirming(null);
    fetchTab(filters, offset);
    return null;
  }

  /* ── Voir détail ── */
  function handleView(f: Facture) { router.push(`/admin/ventes/${f.id}`); }

  /* ── Modifier ── */
  function handleEdit(f: Facture) {
    setEditState({
      facture:         f,
      statut:          f.statut,
      mode_paiement:   f.mode_paiement   ?? "especes",
      saving:          false,
      error:           "",
    });
  }

  async function submitEdit() {
    if (!editState) return;
    setEditState(s => s ? { ...s, saving: true, error: "" } : s);
    const res = await fetch(`/api/admin/ventes/factures/${editState.facture.id}`, {
      method:  "PATCH",
      headers: { "Content-Type": "application/json" },
      body:    JSON.stringify({
        ...(editState.statut !== editState.facture.statut ? { statut: editState.statut } : {}),
        mode_paiement: editState.mode_paiement,
      }),
    });
    if (res.ok) {
      setFactures(prev => prev.map(f => f.id === editState.facture.id
        ? { ...f, statut: editState.statut as Facture["statut"], mode_paiement: editState.mode_paiement }
        : f
      ));
      setEditState(null);
      showFlash("Vente mise à jour ✓");
    } else {
      const data = await res.json();
      setEditState(s => s ? { ...s, saving: false, error: data.error ?? "Erreur" } : s);
    }
  }

  /* ════════════════════════════════════
     RENDER
  ════════════════════════════════════ */
  return (
    <div className="space-y-5">

      {/* Flash */}
      <Flash message={flash} />

      <PageHeader
        title="Ventes"
        accent="amber"
        searchValue={filters.q}
        onSearchChange={q => applyFilters({ ...filters, q })}
        onSearch={e => { e.preventDefault(); applyFilters(filters); }}
        searchPlaceholder="Nom, réf., tél."
        onRefresh={() => fetchTab(filters, offset)}
        refreshLoading={loading}
        ctaLabel="Nouvelle vente"
        ctaShortLabel="Vente"
        onCtaClick={canCreate ? () => router.push("/admin/ventes/nouvelle") : undefined}
      />

      <VentesStats stats={stats} />

      <VentesFilterBar filters={filters} onChange={applyFilters} total={totals.factures} montant={montant} />

      {listError && <Erreur message={listError} />}

      {/* ── List ── */}
      {factures.length === 0 ? (
        <div className="bg-white rounded-[12px] shadow-sm py-20 flex flex-col items-center gap-3 text-slate-500">
          {loading
            ? <><Loader2 className="w-8 h-8 animate-spin" /><p className="text-sm font-semibold">Chargement…</p></>
            : <><Package className="w-10 h-10 opacity-30" /><p className="font-semibold">Aucune vente trouvée</p></>}
        </div>
      ) : (
        <div ref={listRef} className="scroll-mt-20 space-y-4">
          {/* While loading, the previous sales stay in place, dimmed */}
          <div inert={loading} aria-busy={loading} className={`transition-opacity ${loading ? "opacity-50" : ""}`}>
            <VentesTable
              ventes={factures}
              canEdit={canEdit}
              canDelete={canDelete}
              canDeliver={canDeliver}
              canReturn={canReturn}
              onReturn={setReturning}
              onView={handleView}
              onEdit={handleEdit}
              onPrint={handlePrint}
              onDelete={f => setConfirming({
                title: "Supprimer cette vente ?", subtitle: `${f.client_nom} · ${f.reference}`, actionLabel: "Supprimer", danger: true,
                message: "Elle disparaît de l'historique, de la caisse et du stock, y compris pour les jours passés. Pour garder une trace, utilisez plutôt Modifier, puis Annuler la vente.",
                onConfirm: () => deleteVente(f),
              })}
              onDelivered={orderId => setConfirming({
                title: "Valider la livraison ?", message: "La commande sera marquée comme livrée.", actionLabel: "Valider", onConfirm: () => markDelivered(orderId),
              })}
            />
          </div>
          <Pagination offset={offset} limit={LIMIT} total={totals.factures} label="ventes" loading={loading} onChange={paginate} />
        </div>
      )}

      {/* ════════════════════════════════════
          MODAL MODIFIER VENTE
      ════════════════════════════════════ */}
      {editState && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setEditState(null)} />
          <div role="dialog" aria-modal="true" aria-labelledby="modifier-vente"
            className="relative bg-white rounded-[12px] shadow-xl w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-4 border-b border-slate-200">
              <div className="min-w-0">
                <h3 id="modifier-vente" className="font-bold text-slate-900 text-lg">Modifier la vente</h3>
                <p className="mt-0.5 text-sm text-slate-600 break-words">{editState.facture.reference.replace(/-\d{4}$/, "")} · {editState.facture.client_nom}</p>
              </div>
              <button type="button" aria-label="Fermer" onClick={() => setEditState(null)} className="w-10 h-10 -mt-1.5 -mr-2 shrink-0 inline-flex items-center justify-center rounded-[10px] hover:bg-slate-100 text-slate-600 transition-colors"><X className="w-5 h-5" /></button>
            </div>
            <div className="p-5 space-y-5">
              {/* Statut facture: "Payé" and "Annulé" are the result of a payment or a cancellation */}
              {["brouillon", "valide"].includes(editState.facture.statut) && (
                <div>
                  <p className="mb-2 text-sm font-semibold text-slate-700">Statut</p>
                  <div className="grid grid-cols-2 gap-2">
                    {FACTURE_STATUTS.map(s => (
                      <button key={s.value} type="button"
                        aria-pressed={editState.statut === s.value}
                        onClick={() => setEditState(p => p ? { ...p, statut: s.value } : p)}
                        className={`h-11 px-3 inline-flex items-center justify-center gap-2 rounded-[10px] text-sm font-semibold transition-colors ${editState.statut === s.value ? "bg-emerald-100 text-emerald-800" : "bg-slate-200/70 text-slate-700 hover:bg-slate-200"}`}>
                        {editState.statut === s.value && <Check className="w-4 h-4 shrink-0" />} {s.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {/* Paiement: recorded on the sale page, so that the cash register is updated */}
              {editState.facture.source !== "site_order" && !isPaid(editState.facture) && (
                <div className="flex items-center justify-between gap-3 p-3 bg-amber-100 rounded-[10px]">
                  <p className="text-sm text-amber-800">
                    {editState.facture.statut_paiement === "acompte" ? "Acompte versé, solde à encaisser." : "Vente non payée."}
                  </p>
                  <button type="button" onClick={() => router.push(`/admin/ventes/${editState.facture.id}?encaisser=1`)}
                    className="shrink-0 h-10 px-4 rounded-[10px] bg-emerald-800 text-white text-sm font-semibold hover:bg-emerald-900 transition-colors">
                    Encaisser
                  </button>
                </div>
              )}
              {/* Mode paiement: a sale paid in several ways keeps the detail of each one */}
              {editState.facture.mode_paiement !== "mixte" && <div>
                <p className="mb-2 text-sm font-semibold text-slate-700">Mode de paiement</p>
                <div className="grid grid-cols-2 gap-2">
                  {MODES_PAIEMENT.map(m => (
                    <button key={m.value} type="button"
                      aria-pressed={editState.mode_paiement === m.value}
                      onClick={() => setEditState(p => p ? { ...p, mode_paiement: m.value } : p)}
                      className={`min-h-11 px-3 py-1.5 flex items-center gap-2 rounded-[10px] text-sm font-semibold text-left leading-tight transition-colors ${editState.mode_paiement === m.value ? "bg-emerald-100 text-emerald-800" : "bg-slate-200/70 text-slate-700 hover:bg-slate-200"}`}>
                      <m.icon className="w-4 h-4 shrink-0" /> {m.label}
                    </button>
                  ))}
                </div>
              </div>}
              {editState.error && (
                <div className="flex items-center gap-2 px-3 py-2.5 bg-red-100 rounded-[10px] text-red-800 text-sm">
                  <AlertTriangle className="w-4 h-4 shrink-0" /> {editState.error}
                </div>
              )}
              <div className="flex gap-2 pt-1">
                <button onClick={submitEdit} disabled={editState.saving}
                  className="flex-1 h-11 flex items-center justify-center gap-2 rounded-[10px] bg-emerald-800 text-white font-semibold text-sm hover:bg-emerald-900 disabled:opacity-50 transition-colors">
                  {editState.saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  Enregistrer
                </button>
                <button onClick={() => setEditState(null)}
                  className="h-11 px-4 rounded-[10px] bg-slate-200/70 text-slate-700 text-sm font-semibold hover:bg-slate-200 transition-colors">
                  Fermer
                </button>
              </div>
              {editState.facture.source !== "site_order" && (
                <button type="button" onClick={() => openCancel(editState.facture)}
                  className="w-full h-11 text-sm font-semibold text-red-700 hover:bg-red-50 rounded-[10px] transition-colors">
                  Annuler la vente…
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ════════════════════════════════════
          MODAL ANNULER VENTE
      ════════════════════════════════════ */}
      {returning && (
        <RetourVente facture={returning} canExchange={canCreate} onClose={() => setReturning(null)}
          onDone={() => { setReturning(null); showFlash("Retour enregistré ✓"); fetchTab(filters, offset); }} />
      )}

      {cancelState && (
        <Fenetre title="Annuler cette vente ?" subtitle={`${cancelState.facture.client_nom} · ${cancelState.facture.reference}`} busy={cancelState.saving} onClose={() => setCancelState(null)}>
            <div className="space-y-4 text-sm">
              {!cancelState.preview && !cancelState.error && (
                <p className="flex items-center gap-2 text-slate-600"><Loader2 className="w-4 h-4 animate-spin" /> Calcul en cours…</p>
              )}
              {cancelState.preview && (
                <>
                  <div>
                    <p className="font-semibold text-slate-700 mb-1">Stock rendu à la boutique</p>
                    {cancelState.preview.stock.length === 0 ? (
                      <p className="text-slate-600">Aucun</p>
                    ) : (
                      <ul className="space-y-1 text-slate-600">
                        {cancelState.preview.stock.map((item, i) => (
                          <li key={i} className="flex justify-between gap-3"><span>{item.nom}</span><span className="font-semibold">+{item.qty}</span></li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="pt-3 border-t border-slate-200">
                    <p className="flex justify-between gap-3">
                      <span className="font-semibold text-slate-700">Argent rendu aujourd&apos;hui</span>
                      <span className="font-bold text-red-700 tabular-nums">{formatPrice(cancelState.preview.caisse)}</span>
                    </p>
                    <ul className="mt-1 space-y-1 text-slate-600">
                      {cancelState.preview.retraits.map((r, i) => (
                        <li key={i} className="flex justify-between gap-3">
                          <span>{r.caisse ?? modeLabel(r.mode)}</span>
                          <span className="tabular-nums">{formatPrice(r.montant)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <p className="text-slate-600">L&apos;annulation est définitive. La vente reste visible dans l&apos;historique.</p>
                </>
              )}
              {cancelState.error && <Erreur message={cancelState.error} />}
              <Boutons label="Annuler la vente" danger saving={cancelState.saving} disabled={!cancelState.preview} onClick={submitCancel} closeLabel="Garder" onClose={() => setCancelState(null)} />
          </div>
        </Fenetre>
      )}

      {confirming && <Confirmation {...confirming} onClose={() => setConfirming(null)} />}

      {/* ── Print overlay ── */}
      {printFacture && (() => {
        const parsedItems = (() => {
          try { return JSON.parse(printFacture.items); } catch { return []; }
        })();
        return (
          <BoutiqueDocPrint
            type="facture"
            format="A4"
            reference={printFacture.reference}
            date={printFacture.vendu_le ?? printFacture.created_at}
            client_nom={printFacture.client_nom}
            client_tel={printFacture.client_tel}
            items={parsedItems}
            sous_total={printFacture.sous_total}
            {...remisesOf(printFacture)}
            total={printFacture.total}
            mode_paiement={printFacture.mode_paiement}
            statut_paiement={printFacture.statut_paiement}
            adresse_livraison={printFacture.adresse_livraison}
            note={printFacture.note}
            onClose={() => setPrintFacture(null)}
          />
        );
      })()}
    </div>
  );
}
