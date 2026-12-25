"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Banknote, Check, ChevronLeft, Loader2, MapPin, MessageCircle, Phone, Printer, Undo2, User, X } from "lucide-react";
import type { Facture, FactureItem } from "@/lib/admin-db";
import { lienRecu, recuOf, remisesOf } from "@/lib/recu";
import { formatPoints } from "@/lib/clients-regles";
import { formatPrice } from "@/lib/utils";
import { numeroProvisoire } from "@/lib/ventes-regles";
import RetourVente from "@/components/admin/RetourVente";
import BoutiqueDocPrint from "@/components/admin/BoutiqueDocPrint";
import type { PrintItem } from "@/components/admin/BoutiqueDocPrint";
import { AMBER, GREEN, GREY, MODES, RED, Tag } from "@/components/admin/VentesTable";
import PrixPromo from "@/components/admin/PrixPromo";

const MODES_PAIEMENT = [
  { value: "especes",           label: "Espèces" },
  { value: "mix_by_yas",        label: "Mix by Yas" },
  { value: "moov_money",        label: "Moov Money" },
  { value: "virement_bancaire", label: "Virement bancaire" },
];

const CARD   = "min-w-0 bg-white rounded-[12px] shadow-sm";
const BUTTON = "h-11 px-4 inline-flex items-center justify-center gap-2 rounded-[10px] bg-slate-200/70 text-slate-700 text-sm font-semibold hover:bg-slate-200 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600";

const formatTime = (d: string) => new Date(d).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
const formatDay  = (d: string) => new Date(d).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
const modeLabel  = (value: string | null) => MODES[value ?? ""] ?? value ?? "";

/** "6 janvier", with the year when it is not the current one. */
function formatDue(due: Date) {
  const year = due.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
  return due.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year });
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <p className="flex justify-between gap-3 text-sm">
      <span className="text-slate-600">{label}</span>
      <span className="font-semibold text-slate-900 tabular-nums whitespace-nowrap">{value}</span>
    </p>
  );
}

interface PaymentModal {
  montant: string;
  mode:    string;
  saving:  boolean;
  error:   string;
}

export default function FactureDetailPage({ facture: initial, canAddPaiement = true, canReturn = false, canCreate = false, openPayment = false }: {
  facture: Facture; canAddPaiement?: boolean; canReturn?: boolean; canCreate?: boolean; openPayment?: boolean;
}) {
  const facture   = initial;
  const paiements = initial.paiements ?? [];
  const [payModal,  setPayModal]  = useState<PaymentModal | null>(null);
  const sendingRef = useRef(false); // set at once, unlike `saving`: a payment must never be sent twice
  const [showPrint, setShowPrint] = useState(false);
  const [returning, setReturning] = useState(false);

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
  const remises   = remisesOf(facture);
  const couponRemise = isSiteOrder ? Number(facture.coupon_remise ?? 0) : 0;
  // For site orders, payment base = sous_total (delivery fee excluded) minus coupon
  const baseAmount   = isSiteOrder
    ? Math.max(0, Number(facture.sous_total > 0 ? facture.sous_total : facture.total) - couponRemise)
    : Number(facture.total);
  const isPaidFull  = facture.statut_paiement === "paye_total" || facture.statut_paiement === "paye";
  const montantPaye = isPaidFull
    ? baseAmount
    // Same rule as the server: recorded payments first, else the deposit of older invoices
    : paiements.reduce((sum, p) => sum + Number(p.montant), 0) || Number(facture.montant_acompte ?? 0);
  const resteAPayer = Math.max(0, baseAmount - montantPaye);
  const pct = baseAmount > 0 ? Math.min(100, Math.round((montantPaye / baseAmount) * 100)) : 0;

  /* ── Display ── */
  const cancelled = facture.statut === "annule";
  const isRetour  = facture.source === "retour";
  const retours   = facture.retours ?? [];
  const canPay    = resteAPayer > 0 && !cancelled && canAddPaiement;
  const showReturn = canReturn && !cancelled && !isRetour && !isSiteOrder && facture.statut !== "brouillon";
  const receipt   = cancelled || isRetour || isSiteOrder ? null : lienRecu({ ...recuOf(facture), paye: montantPaye });
  const due       = resteAPayer > 0 && facture.date_echeance ? new Date(facture.date_echeance) : null;
  const late      = due !== null && due.setHours(23, 59, 59) < Date.now();
  const sousTotal = Number(facture.sous_total > 0 ? facture.sous_total : facture.total);
  // Only website orders carry a delivery fee; it is not part of the amount to collect.
  // Their total is: subtotal - coupon + delivery fee.
  const frais     = isSiteOrder && facture.sous_total > 0 ? Math.max(0, facture.total - facture.sous_total + couponRemise) : 0;
  const venduLe   = facture.vendu_le ?? facture.created_at;
  const reference = facture.reference.replace(/-\d{4}$/, "");
  // Website orders paid online have no recorded payment
  const historique = isSiteOrder && isPaidFull && paiements.length === 0
    ? [{ id: 0, created_at: facture.created_at, mode: modeLabel(facture.mode_paiement), vendeur: "Site web", montant: baseAmount }]
    : paiements.map(p => ({ ...p, mode: modeLabel(p.mode_paiement), montant: Number(p.montant) }));

  const tags = isRetour ? <Tag label="Retour" color={GREY} /> : (
    <>
      {cancelled ? <Tag label="Annulé" color={RED} />
        : facture.statut === "brouillon" ? <Tag label="Brouillon" color={GREY} />
        : <Tag label="Validé" color={GREEN} />}
      {!cancelled && (resteAPayer <= 0 ? <Tag label="Payé" color={GREEN} />
        : montantPaye > 0 ? <Tag label={`Acompte ${pct} %`} color={AMBER} />
        : <Tag label="Non payé" color={RED} />)}
    </>
  );
  const amountSize = (n: number) => `font-bold leading-tight tabular-nums ${n >= 1e6 ? "text-2xl" : "text-[32px]"}`;

  /* ── Payment modal handlers ── */
  function openPayModal() {
    setPayModal({
      montant: String(resteAPayer),
      // Website orders use other codes for the same modes, such as "tmoney" for Mix by Yas
      mode:    MODES_PAIEMENT.find(m => MODES[m.value] === MODES[facture.mode_paiement ?? ""])?.value ?? "especes",
      saving:  false,
      error:   "",
    });
  }

  // Opened from "Encaisser" in the sales list
  useEffect(() => {
    if (openPayment && canAddPaiement && resteAPayer > 0 && !cancelled) openPayModal();
    // Drop the parameter: the page reloads after a payment and must not ask again
    if (openPayment) window.history.replaceState(null, "", window.location.pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function closePayModal() {
    if (!payModal?.saving) setPayModal(null);
  }

  async function submitPayment() {
    if (!payModal || sendingRef.current) return;
    const amount = Number(payModal.montant);
    if (!amount || amount <= 0) {
      setPayModal(m => m ? { ...m, error: "Montant invalide." } : m);
      return;
    }
    if (amount > resteAPayer) {
      setPayModal(m => m ? { ...m, error: `Montant supérieur au reste à payer (${formatPrice(resteAPayer)}).` } : m);
      return;
    }
    sendingRef.current = true;
    setPayModal(m => m ? { ...m, saving: true, error: "" } : m);

    // The server checks the balance and saves everything in one transaction
    const [url, method, body] = isSiteOrder
      ? [`/api/admin/ventes/factures/${facture.id}`, "PATCH",
         { montant_paiement: amount, mode_paiement: payModal.mode, reste_attendu: resteAPayer }] as const
      : [`/api/admin/creances/${facture.id}/paiement`, "POST",
         { montant: amount, mode_paiement: payModal.mode, reste_attendu: resteAPayer }] as const;
    try {
      const res  = await fetch(url, {
        method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        sendingRef.current = false;
        setPayModal(m => m ? { ...m, saving: false, error: data.error ?? "Erreur serveur" } : m);
        return;
      }
      window.location.reload();
    } catch {
      sendingRef.current = false;
      setPayModal(m => m ? { ...m, saving: false, error: "Erreur réseau, réessayez." } : m);
    }
  }

  return (
    <div className={`max-w-6xl ${canPay ? "max-lg:pb-20" : ""}`}>

      {/* ── Header ── */}
      {/* data-page-header hides the menu row of AdminShell, as on the sales page */}
      <div data-page-header className="flex items-center gap-3">
        <Link href="/admin/ventes" aria-label="Retour aux ventes" title="Retour aux ventes" className={`${BUTTON} w-11 px-0 shrink-0`}>
          <ChevronLeft className="w-5 h-5" />
        </Link>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2.5">
            <h1 title={facture.reference} className="min-w-0 break-words text-lg sm:text-xl font-bold text-slate-900 leading-tight">{isRetour ? "Retour" : "Vente"} {reference}</h1>
            <span className="max-sm:hidden flex gap-1.5">{tags}</span>
          </div>
          <p className="text-[13px] sm:text-sm text-slate-600 leading-snug">
            <span className="sm:hidden">{formatDay(venduLe)}</span>
            <span className="max-sm:hidden">{new Date(venduLe).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}</span>
            {" "}à {formatTime(venduLe)}
            {facture.vendeur && <> · <span className="max-sm:hidden">Vendeur : </span>{facture.vendeur}</>}
          </p>
          {facture.vendu_le && (
            <p className="text-[13px] sm:text-sm text-slate-600 leading-snug">
              Faite hors ligne{facture.cle_unique ? ` (reçu ${numeroProvisoire(facture.cle_unique)})` : ""}, envoyée le {formatDay(facture.created_at)} à {formatTime(facture.created_at)}
            </p>
          )}
        </div>
        {!isRetour && (
          <button type="button" onClick={() => setShowPrint(true)} aria-label="Imprimer la facture" className={`${BUTTON} shrink-0 max-sm:w-11 max-sm:px-0`}>
            <Printer className="w-4 h-4" /> <span className="max-sm:hidden">Imprimer</span>
          </button>
        )}
      </div>
      <div className="sm:hidden mt-3 flex gap-1.5">{tags}</div>

      {/* Two columns on computers. On phones the columns dissolve and `order` sets the sequence. */}
      <div className="mt-3 sm:mt-5 flex flex-col gap-2.5 lg:grid lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[minmax(0,1fr)_330px] lg:gap-3 lg:items-start">
        <div className="max-lg:contents lg:grid lg:gap-3 min-w-0">

          {/* Articles */}
          <section aria-label="Articles" className={`${CARD} order-2 overflow-hidden`}>
            {parsedItems.length === 0 ? (
              <p className="p-5 text-sm text-slate-600">Aucun article</p>
            ) : (
              <>
                <div className="xl:hidden px-5 pt-5 pb-1">
                  <h2 className="font-bold text-slate-900">Articles</h2>
                  <ul className="divide-y divide-slate-100 text-sm">
                    {parsedItems.map((item, i) => (
                      <li key={i} className="py-3 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 break-words leading-snug">{item.nom}</p>
                          <p className="mt-0.5 text-[13px] text-slate-600">{Math.abs(item.qty)} × {formatPrice(item.prix)}</p>
                          {item.etat && <Tag label={item.etat === "abime" ? "Abîmé" : "Remis en stock"} color={item.etat === "abime" ? RED : GREEN} />}
                          {item.pack && <Tag label={`Pack ${item.pack}`} color={GREY} />}
                          {item.entrepot_nom && <Tag label={`Ext. ${item.entrepot_nom}`} color={AMBER} />}
                        </div>
                        <span className="shrink-0 font-semibold text-slate-900 tabular-nums">{formatPrice(item.total)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <table className="max-xl:hidden w-full text-sm">
                  <thead className="bg-slate-200/70 text-slate-700">
                    <tr>
                      {["Article", "Prix", "Quantité", "Total"].map((h, i) => (
                        <th key={h} scope="col" className={`px-5 py-3 text-[13px] font-semibold ${i ? "text-right" : "text-left"}`}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsedItems.map((item, i) => (
                      <tr key={i}>
                        <td className="px-5 py-3.5">
                          <p className="font-semibold text-slate-900 break-words leading-snug">{item.nom}</p>
                          <p className="mt-0.5 text-[13px] text-slate-600">{item.reference}</p>
                          {item.etat && <Tag label={item.etat === "abime" ? "Abîmé" : "Remis en stock"} color={item.etat === "abime" ? RED : GREEN} />}
                          {item.pack && <Tag label={`Pack ${item.pack}`} color={GREY} />}
                          {item.entrepot_nom && <Tag label={`Ext. ${item.entrepot_nom}`} color={AMBER} />}
                        </td>
                        <td className="px-5 py-3.5 text-right text-slate-600 tabular-nums whitespace-nowrap"><PrixPromo prix={item.prix} normal={item.prix_normal ?? item.prix} /></td>
                        <td className="px-5 py-3.5 text-right text-slate-900 tabular-nums">{Math.abs(item.qty)}</td>
                        <td className="px-5 py-3.5 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">{formatPrice(item.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}

            <div className="border-t border-slate-200 xl:border-slate-100 p-5">
              <div className="xl:ml-auto xl:max-w-[300px] space-y-2">
                {sousTotal !== baseAmount && <Line label="Sous-total" value={formatPrice(sousTotal)} />}
                {remises.remise > 0 && <Line label="Remise" value={`− ${formatPrice(remises.remise)}`} />}
                {remises.coupon && <Line label={`Coupon ${remises.coupon.code}`} value={`− ${formatPrice(remises.coupon.montant)}`} />}
                {remises.points && <Line label={formatPoints(remises.points.nombre)} value={`− ${formatPrice(remises.points.montant)}`} />}
                {couponRemise > 0 && <Line label="Coupon" value={`− ${formatPrice(couponRemise)}`} />}
                <p className={`flex items-baseline justify-between gap-3 font-bold text-slate-900 ${sousTotal !== baseAmount ? "pt-3 mt-3 border-t border-slate-200" : ""}`}>
                  <span>Total</span><span className="text-xl tabular-nums whitespace-nowrap">{formatPrice(baseAmount)}</span>
                </p>
                {frais > 0 && <Line label="Livraison, en plus" value={formatPrice(frais)} />}
              </div>
            </div>
          </section>

          {/* Articles given back */}
          {retours.length > 0 && (
            <section className={`${CARD} order-4 p-5`}>
              <h2 className="font-bold text-slate-900">Retours</h2>
              <ul className="mt-1 -mb-3 divide-y divide-slate-100 text-sm">
                {retours.map(r => (
                  <li key={r.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <Link href={`/admin/ventes/${r.id}`} className="font-semibold text-slate-900 hover:underline">{r.reference.replace(/-\d{4}$/, "")}</Link>
                      <p className="mt-0.5 text-[13px] text-slate-600">{formatDay(r.created_at)}, {formatTime(r.created_at)}</p>
                    </div>
                    <span className="shrink-0 font-semibold text-slate-900 tabular-nums">− {formatPrice(Math.abs(r.total))}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Payments received */}
          <section className={`${CARD} order-4 p-5`}>
            <h2 className="font-bold text-slate-900">{isRetour ? "Argent rendu" : "Paiements reçus"}</h2>
            {historique.length > 0 ? (
              <ul className="mt-1 -mb-3 divide-y divide-slate-100 text-sm">
                {historique.map(p => (
                  <li key={p.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900">{formatDay(p.created_at)}, {formatTime(p.created_at)}</p>
                      <p className="mt-0.5 text-[13px] text-slate-600">{[p.mode, p.vendeur].filter(Boolean).join(" · ")}</p>
                    </div>
                    <span className={`shrink-0 font-semibold tabular-nums ${p.montant < 0 ? "text-slate-900" : "text-emerald-700"}`}>{p.montant < 0 ? "−" : "+"} {formatPrice(Math.abs(p.montant))}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-slate-600">
                {isRetour ? "Rien n'a été rendu : la valeur a été retirée de la dette du client." : montantPaye > 0 ? "Le détail des paiements n'a pas été enregistré." : "Aucun paiement enregistré."}
              </p>
            )}
          </section>

          {facture.note && (
            <section className={`${CARD} order-6 p-5`}>
              <h2 className="font-bold text-slate-900">Note</h2>
              <p className="mt-2 text-sm text-slate-900 whitespace-pre-line break-words">{facture.note}</p>
            </section>
          )}
        </div>

        <div className="max-lg:contents lg:grid lg:gap-3 min-w-0">

          {/* Payment state */}
          {isRetour ? (
            <section aria-label="Retour" className="order-1 rounded-[12px] p-5 bg-emerald-800 text-white text-sm">
              <p className="text-emerald-100">Valeur des articles rendus</p>
              <p className={`mt-0.5 ${amountSize(Math.abs(baseAmount))}`}>{formatPrice(Math.abs(baseAmount))}</p>
              {facture.origine && (
                <Link href={`/admin/ventes/${facture.origine.id}`} className="mt-2 inline-block font-semibold underline underline-offset-2">Vente d&apos;origine : {facture.origine.reference.replace(/-\d{4}$/, "")}</Link>
              )}
            </section>
          ) : cancelled ? (
            <section aria-label="Paiement" className="order-1 rounded-[12px] p-5 bg-red-100 text-red-800 text-sm">
              <p className="font-semibold">Vente annulée</p>
              <p className={`mt-0.5 line-through ${amountSize(baseAmount)}`}>{formatPrice(baseAmount)}</p>
              {facture.annulee_le && (
                <p className="mt-2">
                  Le {formatDay(facture.annulee_le)} à {formatTime(facture.annulee_le)}{facture.annulee_par ? ` par ${facture.annulee_par}` : ""}. Stock rendu et caisse corrigée.
                </p>
              )}
            </section>
          ) : resteAPayer > 0 ? (
            <section aria-label="Paiement" className="order-1 rounded-[12px] p-5 bg-emerald-800 text-white text-sm">
              <p className="text-emerald-100">Reste à payer</p>
              <p className={`mt-0.5 ${amountSize(resteAPayer)}`}>{formatPrice(resteAPayer)}</p>
              {due && (late
                ? <p className="mt-1"><Tag label={`En retard depuis le ${formatDue(due)}`} color={RED} /></p>
                : <p className="mt-1 text-emerald-100">Échéance le {formatDue(due)}</p>)}
              <div className="mt-4 h-2 rounded-full bg-emerald-950/50 overflow-hidden">
                <div className="h-full rounded-full bg-emerald-300" style={{ width: `${pct}%` }} />
              </div>
              <p className="mt-2 flex flex-wrap justify-between gap-x-3 text-[13px] tabular-nums">
                <span>Payé {formatPrice(montantPaye)}</span><span>Total {formatPrice(baseAmount)}</span>
              </p>
              {canPay && (
                <button type="button" onClick={openPayModal}
                  className="max-lg:hidden mt-4 w-full h-11 flex items-center justify-center gap-2 rounded-[10px] bg-white text-emerald-800 font-semibold hover:bg-emerald-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-emerald-800">
                  <Banknote className="w-4 h-4" /> Encaisser
                </button>
              )}
            </section>
          ) : (
            <section aria-label="Paiement" className="order-1 rounded-[12px] p-5 bg-emerald-800 text-white text-sm">
              <p className="flex items-center justify-between text-emerald-100">Payé en totalité <Check className="w-5 h-5 text-white" /></p>
              <p className={`mt-0.5 ${amountSize(baseAmount)}`}>{formatPrice(baseAmount)}</p>
              {facture.mode_paiement && <p className="mt-2 text-emerald-100">{modeLabel(facture.mode_paiement)}</p>}
            </section>
          )}

          {(receipt || showReturn) && (
            <div className="order-2 lg:order-none grid gap-2">
              {receipt && <a href={receipt} target="_blank" rel="noopener noreferrer" className={BUTTON}><MessageCircle className="w-4 h-4" /> Envoyer le reçu</a>}
              {showReturn && <button type="button" onClick={() => setReturning(true)} className={BUTTON}><Undo2 className="w-4 h-4" /> Retour ou échange</button>}
            </div>
          )}

          {/* Client */}
          <section className={`${CARD} order-3 p-5 text-sm`}>
            <h2 className="text-base font-bold text-slate-900">Client</h2>
            <p className="mt-2.5 text-lg font-bold text-slate-900 leading-snug break-words">{facture.client_nom}</p>
            {facture.client_tel && <p className="text-slate-600">{facture.client_tel}</p>}
            {facture.client_email && <p className="text-slate-600 break-words">{facture.client_email}</p>}
            <div className="mt-4 flex gap-2">
              {facture.client_tel && (
                <a href={`tel:${facture.client_tel.replace(/[^\d+]/g, "")}`} className={`${BUTTON} flex-1`}><Phone className="w-4 h-4" /> Appeler</a>
              )}
              <Link href={`/admin/boutique-clients?q=${encodeURIComponent(facture.client_nom ?? "")}`} className={`${BUTTON} flex-1`}>
                <User className="w-4 h-4" /> Fiche
              </Link>
            </div>
          </section>

          {/* Delivery */}
          {facture.avec_livraison === 1 && (
            <section className={`${CARD} order-5 p-5 text-sm`}>
              <h2 className="text-base font-bold text-slate-900">Livraison</h2>
              <p className="mt-2 text-slate-900 break-words">{facture.adresse_livraison || "Adresse non renseignée"}</p>
              {facture.contact_livraison && <p className="text-slate-600">Contact : {facture.contact_livraison}</p>}
              {facture.lien_localisation && (
                <a href={facture.lien_localisation} target="_blank" rel="noopener noreferrer" className={`${BUTTON} mt-3.5 w-full`}>
                  <MapPin className="w-4 h-4" /> Voir le lieu
                </a>
              )}
            </section>
          )}
        </div>
      </div>

      {/* ── Always at hand on phones ── */}
      {canPay && (
        <div className="lg:hidden fixed inset-x-0 bottom-0 z-20 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] bg-white shadow-[0_-4px_16px_rgba(15,23,42,0.08)]">
          <button type="button" onClick={openPayModal}
            className="w-full h-12 flex items-center justify-center gap-2 rounded-[10px] bg-emerald-800 text-white text-sm font-semibold hover:bg-emerald-900 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2">
            <Banknote className="w-4 h-4" /> Encaisser {formatPrice(resteAPayer)}
          </button>
        </div>
      )}

      {/* ════ Payment modal ════ */}
      {payModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onKeyDown={e => { if (e.key === "Escape") closePayModal(); }}>
          <div className="absolute inset-0 bg-slate-900/50" onClick={closePayModal} />
          <form role="dialog" aria-modal="true" aria-labelledby="encaisser-vente" noValidate
            onSubmit={e => { e.preventDefault(); submitPayment(); }}
            className="relative bg-white rounded-[12px] shadow-xl w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-4 border-b border-slate-200">
              <div className="min-w-0">
                <h3 id="encaisser-vente" className="font-bold text-slate-900 text-lg">Encaisser</h3>
                <p className="mt-0.5 text-sm text-slate-600 break-words">{reference} · {facture.client_nom}</p>
              </div>
              <button type="button" aria-label="Fermer" onClick={closePayModal} className="w-10 h-10 -mt-1.5 -mr-2 shrink-0 inline-flex items-center justify-center rounded-[10px] hover:bg-slate-100 text-slate-600 transition-colors"><X className="w-5 h-5" /></button>
            </div>
            <div className="p-5 space-y-5">
              <div>
                <div className="mb-2 flex items-center justify-between gap-3 text-sm">
                  <label htmlFor="montant-encaisse" className="font-semibold text-slate-700">Montant reçu</label>
                  <button type="button" onClick={() => setPayModal(m => m ? { ...m, montant: String(resteAPayer), error: "" } : m)}
                    className="py-1 font-semibold text-emerald-800 hover:underline tabular-nums">Tout : {formatPrice(resteAPayer)}</button>
                </div>
                <div className="relative">
                  <input id="montant-encaisse" type="number" inputMode="numeric" min={1} max={resteAPayer} autoFocus
                    value={payModal.montant}
                    onChange={e => setPayModal(m => m ? { ...m, montant: e.target.value, error: "" } : m)}
                    className="w-full h-12 pl-4 pr-16 rounded-[10px] bg-slate-200/70 text-lg font-bold text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-600" />
                  <span className="absolute right-4 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-600 pointer-events-none">FCFA</span>
                </div>
              </div>
              <div>
                <p className="mb-2 text-sm font-semibold text-slate-700">Mode de paiement</p>
                <div className="grid grid-cols-2 gap-2">
                  {MODES_PAIEMENT.map(m => (
                    <button key={m.value} type="button" aria-pressed={payModal.mode === m.value}
                      onClick={() => setPayModal(p => p ? { ...p, mode: m.value } : p)}
                      className={`min-h-11 px-3 py-1.5 flex items-center justify-center gap-2 rounded-[10px] text-sm font-semibold leading-tight transition-colors ${payModal.mode === m.value ? "bg-emerald-100 text-emerald-800" : "bg-slate-200/70 text-slate-700 hover:bg-slate-200"}`}>
                      {payModal.mode === m.value && <Check className="w-4 h-4 shrink-0" />} {m.label}
                    </button>
                  ))}
                </div>
              </div>
              {payModal.error && (
                <p role="alert" className="flex items-center gap-2 px-3 py-2.5 bg-red-100 rounded-[10px] text-red-800 text-sm">
                  <AlertTriangle className="w-4 h-4 shrink-0" /> {payModal.error}
                </p>
              )}
              <div className="flex gap-2 pt-1">
                <button type="submit" disabled={payModal.saving}
                  className="flex-1 h-11 flex items-center justify-center gap-2 rounded-[10px] bg-emerald-800 text-white font-semibold text-sm hover:bg-emerald-900 disabled:opacity-50 transition-colors">
                  {payModal.saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Enregistrer
                </button>
                <button type="button" onClick={closePayModal} className={BUTTON}>Fermer</button>
              </div>
            </div>
          </form>
        </div>
      )}

      {returning && <RetourVente facture={facture} canExchange={canCreate} onDone={() => window.location.reload()} onClose={() => setReturning(false)} />}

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
            date={venduLe}
            client_nom={facture.client_nom}
            client_tel={facture.client_tel}
            items={printItems}
            sous_total={facture.sous_total}
            {...remisesOf(facture)}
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
