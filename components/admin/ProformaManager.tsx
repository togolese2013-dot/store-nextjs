"use client";

import { useState, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, FilePlus, Printer, ShoppingCart, Trash2 } from "lucide-react";
import PageHeader from "@/components/admin/PageHeader";
import ProformaDocPrint from "@/components/admin/ProformaDocPrint";
import type { Devis } from "@/lib/admin-db";
import { Chargement, Confirmation, Flash } from "@/components/admin/Fenetre";
import Pagination from "@/components/admin/Pagination";
import RowMenu, { ICON_BUTTON } from "@/components/admin/RowMenu";
import { AMBER, GREEN, GREY, RED } from "@/components/admin/VentesTable";
import { CARD, EMPTY, TD, TH, TH_END, THEAD } from "@/components/admin/ui";

const STATUT_CFG: Record<string, { label: string; color: string }> = {
  brouillon: { label: "Brouillon", color: GREY },
  envoye:    { label: "Envoyé",    color: GREY },
  accepte:   { label: "Accepté",   color: GREEN },
  refuse:    { label: "Refusé",    color: RED },
  expire:    { label: "Expiré",    color: AMBER },
};

const LIMIT = 25;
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
  const [printDoc, setPrintDoc] = useState<Devis | null>(null);

  /* ── Flash ── */
  function showFlash(message: string, error = false) {
    setFlash({ message, error });
    setTimeout(() => setFlash({ message: "", error: false }), error ? 5000 : 2500);
  }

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

  const money  = (n: number) => `${fmt(n)} FCFA`;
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
        searchPlaceholder="Client, réf." ctaLabel="Nouveau proforma" ctaShortLabel="Proforma" onCtaClick={() => router.push("/admin/proforma/nouveau")} />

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

      {toDelete && (
        <Confirmation title="Supprimer ce proforma ?" subtitle={`${toDelete.reference} · ${toDelete.client_nom}`} message="Cette action est irréversible."
          actionLabel="Supprimer" danger onConfirm={() => deleteDevis(toDelete.id)} onClose={() => setToDelete(null)} />
      )}

      {/* ══ Print overlay ══ */}
      {printDoc && <ProformaDocPrint devis={printDoc} onClose={() => setPrintDoc(null)} />}
    </div>
  );
}
