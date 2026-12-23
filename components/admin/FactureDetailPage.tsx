"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft, Phone, User, Printer, Truck, MapPin,
  Check, X, Loader2, AlertTriangle,
} from "lucide-react";
import type { Facture, FactureItem, FacturePaiement } from "@/lib/admin-db";
import { formatPrice } from "@/lib/utils";
import BoutiqueDocPrint from "@/components/admin/BoutiqueDocPrint";
import type { PrintItem } from "@/components/admin/BoutiqueDocPrint";
import { MOBILE_CARDS } from "./mobileCards";

const MODES_PAIEMENT = [
  { value: "especes",           label: "Espèces" },
  { value: "mix_by_yas",        label: "Mix by Yas" },
  { value: "moov_money",        label: "Moov Money" },
  { value: "virement_bancaire", label: "Virement bancaire" },
];

const STATUT_COLORS: Record<string, string> = {
  brouillon: "bg-slate-100 text-slate-600",
  valide:    "bg-blue-100 text-blue-700",
  paye:      "bg-emerald-100 text-emerald-700",
  annule:    "bg-red-100 text-red-700",
};

const STATUT_LABELS: Record<string, string> = {
  brouillon: "Brouillon",
  valide:    "Validé",
  paye:      "Payé",
  annule:    "Annulé",
};

function formatDate(d: string) {
  const dt = new Date(d);
  return (
    dt.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" }) +
    " " +
    dt.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
  );
}

function formatDateShort(d: string) {
  return new Date(d).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function modeLabel(value: string | null) {
  return MODES_PAIEMENT.find(m => m.value === value)?.label ?? value ?? "—";
}


interface PaymentModal {
  montant:   string;
  mode:      string;
  reference: string;
  notes:     string;
  saving:    boolean;
  error:     string;
}

export default function FactureDetailPage({ facture: initial, canAddPaiement = true }: { facture: Facture; canAddPaiement?: boolean }) {
  const router   = useRouter();
  const [facture, setFacture] = useState<Facture>(initial);
  const [paiements, setPaiements] = useState<FacturePaiement[]>(initial.paiements ?? []);
  const [payModal,  setPayModal]  = useState<PaymentModal | null>(null);
  const [showPrint, setShowPrint] = useState(false);

  /* ── Parse items ── */
  const parsedItems: FactureItem[] = (() => {
    try {
      const raw = facture.items;
      if (typeof raw === "string") return JSON.parse(raw);
      if (Array.isArray(raw)) return raw as FactureItem[];
    } catch { /* ignore */ }
    return [];
  })();

  /* ── Payment calculations ── */
  const isSiteOrder  = facture.source === "site_order";
  const couponRemise = isSiteOrder ? Number(facture.coupon_remise ?? 0) : 0;
  // For site orders, payment base = sous_total (delivery fee excluded) minus coupon
  const baseAmount   = isSiteOrder
    ? Math.max(0, Number(facture.sous_total > 0 ? facture.sous_total : facture.total) - couponRemise)
    : Number(facture.total);
  const isPaidFull  = facture.statut_paiement === "paye_total" || facture.statut_paiement === "paye";
  const montantPaye = isPaidFull
    ? baseAmount
    // Same rule as the server: recorded payments first, else the deposit of older invoices
    : (!isSiteOrder && paiements.reduce((sum, p) => sum + Number(p.montant), 0)) || Number(facture.montant_acompte ?? 0);
  const resteAPayer = Math.max(0, baseAmount - montantPaye);
  const pct = baseAmount > 0 ? Math.round((montantPaye / baseAmount) * 100) : 0;


  /* ── Payment modal handlers ── */
  function openPayModal() {
    setPayModal({
      montant:   String(resteAPayer),
      mode:      facture.mode_paiement ?? "especes",
      reference: "",
      notes:     "",
      saving:    false,
      error:     "",
    });
  }

  async function submitPayment() {
    if (!payModal) return;
    const amount = Number(payModal.montant);
    if (!amount || amount <= 0) {
      setPayModal(m => m ? { ...m, error: "Montant invalide." } : m);
      return;
    }
    if (!isSiteOrder && amount > resteAPayer) {
      setPayModal(m => m ? { ...m, error: `Montant supérieur au reste à payer (${formatPrice(resteAPayer)}).` } : m);
      return;
    }
    setPayModal(m => m ? { ...m, saving: true, error: "" } : m);

    // Boutique invoices: the server computes the balance and saves everything in one transaction
    if (!isSiteOrder) {
      try {
        const res  = await fetch(`/api/admin/creances/${facture.id}/paiement`, {
          method:  "POST",
          headers: { "Content-Type": "application/json" },
          body:    JSON.stringify({ montant: amount, mode_paiement: payModal.mode, reste_attendu: resteAPayer }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setPayModal(m => m ? { ...m, saving: false, error: data.error ?? "Erreur serveur" } : m);
          return;
        }
        window.location.reload();
      } catch {
        setPayModal(m => m ? { ...m, saving: false, error: "Erreur réseau, réessayez." } : m);
      }
      return;
    }

    const newTotal   = montantPaye + amount;
    const nowPaidFull = newTotal >= Number(facture.total);

    const body: Record<string, unknown> = {
      statut_paiement:  nowPaidFull ? "paye_total" : "acompte",
      mode_paiement:    payModal.mode,
      montant_acompte:  nowPaidFull ? null : newTotal,
      montant_paiement: amount,
    };
    if (nowPaidFull) body.statut = "paye";

    try {
      const res = await fetch(`/api/admin/ventes/factures/${facture.id}`, {
        method:  "PATCH",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify(body),
      });

      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        setFacture(f => ({
          ...f,
          statut:          nowPaidFull ? "paye" : f.statut,
          statut_paiement: nowPaidFull ? "paye_total" : "acompte",
          mode_paiement:   payModal.mode,
          montant_acompte: nowPaidFull ? null : newTotal,
        }));
        setPaiements(prev => [...prev, {
          id:            Date.now(),
          facture_id:    facture.id,
          montant:       amount,
          mode_paiement: payModal.mode,
          vendeur:       data.vendeur ?? null,
          created_at:    new Date().toISOString(),
        }]);
        setPayModal(null);
      } else {
        const data = await res.json().catch(() => ({}));
        setPayModal(m => m ? { ...m, saving: false, error: data.error ?? "Erreur serveur" } : m);
      }
    } catch {
      setPayModal(m => m ? { ...m, saving: false, error: "Erreur réseau, réessayez." } : m);
    }
  }

  return (
    <div className="space-y-5 max-w-6xl">

      {/* ── Top bar ── */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            onClick={() => router.push("/admin/ventes")}
            className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-900 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Retour
          </button>
          <span className="text-slate-300">/</span>
          <span className="text-sm font-mono font-bold text-indigo-700">
            {facture.reference.replace(/-\d{4}$/, "")}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowPrint(true)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-200 bg-amber-50 text-sm text-amber-700 font-semibold hover:bg-amber-100 transition-colors"
          >
            <Printer className="w-4 h-4" />
            Facture A5
          </button>
        </div>
      </div>

      {/* ── 2-col layout ── */}
      <div className="grid lg:grid-cols-[2fr_1fr] gap-5 items-start">

        {/* ════ Left column ════ */}
        <div className="space-y-5">

          {/* Articles */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
              <h2 className="font-bold text-slate-900 text-base">Articles</h2>
              <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${
                facture.statut === "annule" ? STATUT_COLORS.annule :
                isPaidFull ? STATUT_COLORS.paye :
                STATUT_COLORS[facture.statut] ?? "bg-slate-100 text-slate-600"
              }`}>
                {facture.statut === "annule" ? "Annulé" :
                 isPaidFull ? "Payé" :
                 STATUT_LABELS[facture.statut] ?? facture.statut}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className={`${MOBILE_CARDS} w-full text-sm`}>
                <thead className="bg-slate-50 border-b border-slate-100">
                  <tr>
                    <th className="text-left  px-6 py-3 font-semibold text-slate-500 text-xs">Produit</th>
                    <th className="text-right px-4 py-3 font-semibold text-slate-500 text-xs">Prix Unitaire</th>
                    <th className="text-center px-4 py-3 font-semibold text-slate-500 text-xs">Quantité</th>
                    <th className="text-right px-4 py-3 font-semibold text-slate-500 text-xs">Remise</th>
                    <th className="text-right px-6 py-3 font-semibold text-slate-500 text-xs">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {parsedItems.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-6 py-10 text-center text-slate-400 text-sm">
                        Aucun article
                      </td>
                    </tr>
                  ) : parsedItems.map((item, i) => (
                    <tr key={i} className="hover:bg-slate-50/60">
                      <td data-primary className="px-6 py-4">
                        <p className="font-semibold text-slate-900">{item.nom}</p>
                        <p className="text-xs text-slate-400 font-mono mt-0.5">{item.reference}</p>
                        {item.entrepot_nom && (
                          <span className="inline-block mt-1 px-1.5 py-0.5 text-[10px] font-medium bg-orange-100 text-orange-600 rounded">
                            Ext. {item.entrepot_nom}
                          </span>
                        )}
                      </td>
                      <td data-label="Prix Unitaire" className="px-4 py-4 text-right text-slate-700 tabular-nums">
                        {formatPrice(item.prix)}
                      </td>
                      <td data-label="Quantité" className="px-4 py-4 text-center text-slate-700">{item.qty}</td>
                      <td data-label="Remise" className="px-4 py-4 text-right text-slate-400">0 FCFA</td>
                      <td data-label="Total" className="px-6 py-4 text-right font-semibold text-slate-900 tabular-nums">
                        {formatPrice(item.total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Totals */}
            <div className="border-t border-slate-100 divide-y divide-slate-50">
              <div className="px-6 py-3 flex justify-between text-sm">
                <span className="text-slate-500">Total HT</span>
                <span className="font-semibold text-slate-900 tabular-nums">
                  {formatPrice(facture.sous_total > 0 ? facture.sous_total : facture.total)}
                </span>
              </div>
              {(() => {
                const frais = facture.sous_total > 0 ? facture.total - facture.sous_total : 0;
                return frais > 0 ? (
                  <div className="px-6 py-3 flex justify-between text-sm">
                    <span className="text-slate-500">Frais de livraison</span>
                    <span className="font-semibold text-slate-900 tabular-nums">{formatPrice(frais)}</span>
                  </div>
                ) : null;
              })()}
              {facture.remise > 0 && (
                <div className="px-6 py-3 flex justify-between text-sm">
                  <span className="text-slate-500">Remise</span>
                  <span className="font-semibold text-emerald-600 tabular-nums">−{formatPrice(facture.remise)}</span>
                </div>
              )}
              {couponRemise > 0 && (
                <div className="px-6 py-3 flex justify-between text-sm">
                  <span className="text-slate-500">Coupon</span>
                  <span className="font-semibold text-emerald-600 tabular-nums">−{formatPrice(couponRemise)}</span>
                </div>
              )}
              {montantPaye > 0 && (
                <div className="px-6 py-3 flex justify-between text-sm">
                  <span className="font-semibold text-slate-700">Montant Payé</span>
                  <span className="font-bold text-emerald-600 tabular-nums">{formatPrice(montantPaye)}</span>
                </div>
              )}
              {resteAPayer > 0 && (
                <div className="px-6 py-3 flex justify-between text-sm">
                  <span className="font-semibold text-slate-700">Reste à Payer</span>
                  <span className="font-bold text-red-600 tabular-nums">{formatPrice(resteAPayer)}</span>
                </div>
              )}
            </div>
          </div>

          {/* Livraison (si applicable) */}
          {facture.avec_livraison === 1 && (
            <div className="bg-white rounded-2xl border border-indigo-100 overflow-hidden">
              <div className="flex items-center gap-2 px-6 py-4 border-b border-indigo-100">
                <Truck className="w-4 h-4 text-indigo-500" />
                <h2 className="font-bold text-slate-900 text-base">Livraison</h2>
              </div>
              <div className="px-6 py-5 space-y-3 text-sm">
                {facture.adresse_livraison && (
                  <div className="flex justify-between gap-4">
                    <span className="text-slate-500 shrink-0">Adresse</span>
                    <span className="text-slate-900 font-medium text-right">{facture.adresse_livraison}</span>
                  </div>
                )}
                {facture.contact_livraison && (
                  <div className="flex justify-between gap-4">
                    <span className="text-slate-500 shrink-0">Contact</span>
                    <span className="text-slate-900">{facture.contact_livraison}</span>
                  </div>
                )}
                {facture.lien_localisation && (
                  <a href={facture.lien_localisation} target="_blank" rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-3 py-2 bg-indigo-50 text-indigo-600 rounded-xl text-sm font-semibold hover:bg-indigo-100 transition-colors">
                    <MapPin className="w-4 h-4" />
                    Voir la localisation
                  </a>
                )}
              </div>
            </div>
          )}

          {/* Historique des paiements */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100">
              <h2 className="font-bold text-slate-900 text-base">Historique des Paiements</h2>
            </div>
            {(paiements.length > 0 || (isSiteOrder && isPaidFull)) ? (
              <div className="overflow-x-auto">
                <table className={`${MOBILE_CARDS} w-full text-sm`}>
                  <thead className="bg-slate-50 border-b border-slate-100">
                    <tr>
                      <th className="text-left  px-6 py-3 font-semibold text-slate-500 text-xs">Date</th>
                      <th className="text-left  px-4 py-3 font-semibold text-slate-500 text-xs">Mode</th>
                      <th className="text-right px-4 py-3 font-semibold text-slate-500 text-xs">Montant</th>
                      <th className="text-left  px-6 py-3 font-semibold text-slate-500 text-xs">Enregistré par</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {isSiteOrder && isPaidFull && paiements.length === 0 && (
                      <tr className="hover:bg-slate-50/60">
                        <td data-primary className="px-6 py-3.5 text-slate-600 text-xs whitespace-nowrap">{formatDate(facture.created_at)}</td>
                        <td data-label="Mode" className="px-4 py-3.5 text-slate-700">{modeLabel(facture.mode_paiement)}</td>
                        <td data-label="Montant" className="px-4 py-3.5 text-right font-semibold text-emerald-600 tabular-nums">{formatPrice(baseAmount)}</td>
                        <td data-label="Enregistré par" className="px-6 py-3.5 text-slate-400 italic">Site web</td>
                      </tr>
                    )}
                    {paiements.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50/60">
                        <td data-primary className="px-6 py-3.5 text-slate-600 text-xs whitespace-nowrap">{formatDate(p.created_at)}</td>
                        <td data-label="Mode" className="px-4 py-3.5 text-slate-700">{modeLabel(p.mode_paiement)}</td>
                        <td data-label="Montant" className="px-4 py-3.5 text-right font-semibold text-emerald-600 tabular-nums">{formatPrice(Number(p.montant))}</td>
                        <td data-label="Enregistré par" className="px-6 py-3.5 text-slate-600">{p.vendeur ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="px-6 py-10 text-center text-slate-400 text-sm">
                Aucun paiement enregistré
              </div>
            )}
          </div>

          {/* Note */}
          {facture.note && (
            <div className="bg-amber-50 border border-amber-100 rounded-2xl px-6 py-4">
              <p className="text-xs font-bold text-amber-600 uppercase tracking-wider mb-1.5">Note</p>
              <p className="text-sm text-amber-900">{facture.note}</p>
            </div>
          )}
        </div>

        {/* ════ Right column ════ */}
        <div className="space-y-5">

          {/* Client */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100">
              <h2 className="font-bold text-slate-900 text-base">Client</h2>
            </div>
            <div className="px-6 py-5 space-y-4">
              <div>
                <p className="text-xl font-bold text-slate-900">{facture.client_nom?.toUpperCase()}</p>
                {facture.client_tel && (
                  <p className="flex items-center gap-1.5 text-slate-500 text-sm mt-1">
                    <Phone className="w-3.5 h-3.5" />
                    {facture.client_tel}
                  </p>
                )}
                {facture.client_email && (
                  <p className="text-slate-400 text-sm mt-0.5">{facture.client_email}</p>
                )}
              </div>

              <div className="space-y-2.5 text-sm divide-y divide-slate-50">
                <div className="flex justify-between pt-1">
                  <span className="text-slate-500">Date création</span>
                  <span className="font-semibold text-slate-900">{formatDate(facture.created_at)}</span>
                </div>
                {!isPaidFull && (
                  <div className="flex justify-between pt-2.5">
                    <span className="text-slate-500">Date échéance</span>
                    <span className="font-semibold text-slate-900">
                      {facture.date_echeance ? formatDateShort(facture.date_echeance) : "Non définie"}
                    </span>
                  </div>
                )}
                {facture.mode_paiement && (
                  <div className="flex justify-between pt-2.5">
                    <span className="text-slate-500">Mode de paiement</span>
                    <span className="font-semibold text-slate-900">{modeLabel(facture.mode_paiement)}</span>
                  </div>
                )}
                {facture.vendeur && (
                  <div className="flex justify-between pt-2.5">
                    <span className="text-slate-500">Vendeur</span>
                    <span className="font-semibold text-slate-900">{facture.vendeur}</span>
                  </div>
                )}
              </div>

              <a
                href={`/admin/boutique-clients?q=${encodeURIComponent(facture.client_nom ?? "")}`}
                className="flex items-center justify-center gap-2 w-full px-4 py-2.5 rounded-xl border border-indigo-200 text-indigo-600 text-sm font-semibold hover:bg-indigo-50 transition-colors"
              >
                <User className="w-4 h-4" />
                Voir fiche client
              </a>
            </div>
          </div>

          {/* État du paiement */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100">
              <h2 className="font-bold text-slate-900 text-base">État du Paiement</h2>
            </div>
            <div className="px-6 py-5 space-y-4">

              {/* Progress bar */}
              <div>
                <div className="flex justify-between items-center mb-2">
                  <span className="text-sm text-slate-600">
                    Payé : <span className="font-semibold tabular-nums">{formatPrice(montantPaye)}</span>
                  </span>
                  <span className="text-sm font-bold text-slate-700">{pct}%</span>
                </div>
                <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      pct >= 100 ? "bg-emerald-500" : pct > 0 ? "bg-amber-400" : "bg-slate-200"
                    }`}
                    style={{ width: `${Math.min(100, pct)}%` }}
                  />
                </div>
              </div>

              {/* Amounts */}
              <div className="space-y-2 text-sm divide-y divide-slate-50">
                <div className="flex justify-between pt-1">
                  <span className="text-slate-500">Total</span>
                  <span className="font-bold text-slate-900 tabular-nums">{formatPrice(baseAmount)}</span>
                </div>
                {resteAPayer > 0 ? (
                  <div className="flex justify-between pt-2.5">
                    <span className="text-slate-500">Reste à payer</span>
                    <span className="font-bold text-red-600 tabular-nums">{formatPrice(resteAPayer)}</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 pt-2.5 text-emerald-600 text-sm font-semibold">
                    <Check className="w-4 h-4" />
                    Entièrement payé
                  </div>
                )}
              </div>

              {/* CTA */}
              {resteAPayer > 0 && facture.statut !== "annule" && canAddPaiement && (
                <button
                  onClick={openPayModal}
                  className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-indigo-600 text-white font-bold text-sm hover:bg-indigo-700 transition-colors"
                >
                  Enregistrer un Paiement
                </button>
              )}
            </div>
          </div>

        </div>
      </div>

      {/* ════ Payment Modal ════ */}
      {payModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setPayModal(null)} />
          <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto">

            <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-slate-100">
              <h3 className="font-bold text-slate-900 text-lg">Enregistrer un Paiement</h3>
              <button onClick={() => setPayModal(null)} className="p-2 rounded-xl hover:bg-slate-100 text-slate-400 transition-colors">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-6 py-5 space-y-5">
              {/* Montant */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">Montant à payer</label>
                <div className="flex rounded-xl border border-slate-200 overflow-hidden focus-within:border-indigo-400 transition-colors">
                  <input
                    type="number"
                    min={1}
                    max={resteAPayer}
                    value={payModal.montant}
                    onChange={e => setPayModal(m => m ? { ...m, montant: e.target.value } : m)}
                    className="flex-1 px-4 py-3 text-sm outline-none"
                    autoFocus
                  />
                  <span className="px-4 py-3 bg-slate-50 text-slate-500 text-sm font-semibold border-l border-slate-200">
                    FCFA
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between">
                  <p className="text-xs text-slate-400">
                    Reste à payer : {new Intl.NumberFormat("fr-FR").format(resteAPayer)} FCFA
                  </p>
                  <button
                    type="button"
                    onClick={() => setPayModal(m => m ? { ...m, montant: String(resteAPayer) } : m)}
                    className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 transition-colors"
                  >
                    Solder le reste →
                  </button>
                </div>
              </div>

              {/* Mode */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">Mode de paiement</label>
                <select
                  value={payModal.mode}
                  onChange={e => setPayModal(m => m ? { ...m, mode: e.target.value } : m)}
                  className="w-full px-4 py-3 text-sm bg-white rounded-xl border border-slate-200 focus:outline-none focus:border-indigo-400 transition-colors"
                >
                  {MODES_PAIEMENT.map(m => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                </select>
              </div>

              {/* Référence */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Référence <span className="font-normal text-slate-400">(optionnel)</span>
                </label>
                <input
                  type="text"
                  value={payModal.reference}
                  onChange={e => setPayModal(m => m ? { ...m, reference: e.target.value } : m)}
                  placeholder="Numéro de transaction..."
                  className="w-full px-4 py-3 text-sm bg-white rounded-xl border border-slate-200 focus:outline-none focus:border-indigo-400 transition-colors"
                />
              </div>

              {/* Notes */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Notes <span className="font-normal text-slate-400">(optionnel)</span>
                </label>
                <textarea
                  rows={3}
                  value={payModal.notes}
                  onChange={e => setPayModal(m => m ? { ...m, notes: e.target.value } : m)}
                  className="w-full px-4 py-3 text-sm bg-white rounded-xl border border-slate-200 focus:outline-none focus:border-indigo-400 transition-colors resize-none"
                />
              </div>

              {payModal.error && (
                <div className="flex items-center gap-2 px-3 py-2.5 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm">
                  <AlertTriangle className="w-4 h-4 shrink-0" /> {payModal.error}
                </div>
              )}

              <div className="flex gap-3 pt-1">
                <button
                  onClick={() => setPayModal(null)}
                  className="flex-1 px-4 py-3 rounded-xl bg-slate-100 text-slate-700 font-semibold text-sm hover:bg-slate-200 transition-colors"
                >
                  Annuler
                </button>
                <button
                  onClick={submitPayment}
                  disabled={payModal.saving}
                  className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl bg-indigo-600 text-white font-bold text-sm hover:bg-indigo-700 disabled:opacity-50 transition-colors"
                >
                  {payModal.saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  Enregistrer
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ══ Facture A5 print overlay ══ */}
      {showPrint && (() => {
        const printItems: PrintItem[] = parsedItems.map(i => ({
          nom:       i.nom,
          reference: i.reference,
          qty:       i.qty,
          prix:      i.prix,
          total:     i.total,
        }));
        return (
          <BoutiqueDocPrint
            type="facture"
            format="A5"
            reference={facture.reference}
            date={facture.created_at}
            client_nom={facture.client_nom}
            client_tel={facture.client_tel}
            items={printItems}
            sous_total={facture.sous_total}
            remise={facture.remise}
            total={facture.total}
            mode_paiement={facture.mode_paiement}
            statut_paiement={facture.statut_paiement}
            adresse_livraison={facture.adresse_livraison}
            note={facture.note}
            onClose={() => setShowPrint(false)}
          />
        );
      })()}
    </div>
  );
}
