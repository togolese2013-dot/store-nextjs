"use client";

import Link from "next/link";
import { Eye, MessageCircle, Pencil, Printer, Trash2, Truck, Undo2 } from "lucide-react";
import type { Facture, FactureItem } from "@/lib/admin-db";
import { formatPoints } from "@/lib/clients-regles";
import { lienRecu, recuOf, remisesOf } from "@/lib/recu";
import { formatPrice } from "@/lib/utils";
import RowMenu, { ICON_BUTTON } from "@/components/admin/RowMenu";

interface Props {
  ventes:      Facture[];
  canEdit:     boolean;
  canDelete:   boolean;
  canDeliver:  boolean;
  canReturn:   boolean;
  onView:      (f: Facture) => void;
  onEdit:      (f: Facture) => void;
  onPrint:     (f: Facture) => void;
  onDelete:    (f: Facture) => void;
  onDelivered: (orderId: number) => void;
  onReturn:    (f: Facture) => void;
}

export const MODES: Record<string, string> = {
  especes: "Espèces", mix_by_yas: "Mix by Yas", tmoney: "Mix by Yas", yas_direct: "Mix by Yas",
  moov_money: "Moov Money", moov_direct: "Moov Money", virement_bancaire: "Virement", virement: "Virement",
  mixte: "Mixte", retour: "Retour d'articles",
};

export const GREEN = "bg-emerald-100 text-emerald-800", AMBER = "bg-amber-100 text-amber-800";
export const RED   = "bg-red-100 text-red-800",         GREY  = "bg-slate-200/70 text-slate-700";

/** Everything a row shows, worked out once for the table and the phone cards. */
function describe(f: Facture) {
  const total     = f.source === "site_order" ? Math.max(0, (f.sous_total ?? f.total) - (f.coupon_remise ?? 0)) : f.total;
  const cancelled = f.statut === "annule";
  const retour    = f.source === "retour";
  const paid      = f.statut === "paye" || f.statut_paiement === "paye_total" || f.statut_paiement === "paye";
  const deposit   = !paid && f.statut_paiement === "acompte" ? Number(f.montant_acompte ?? 0) : 0;

  const created = new Date(f.vendu_le ?? f.created_at);
  const daysAgo = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(created).setHours(0, 0, 0, 0)) / 864e5);
  const due     = !paid && !cancelled && f.date_echeance ? new Date(f.date_echeance) : null;
  const late    = due !== null && due.setHours(23, 59, 59) < Date.now();

  let items: FactureItem[] = [];
  try {
    const parsed: unknown = typeof f.items === "string" ? JSON.parse(f.items) : f.items;
    if (Array.isArray(parsed)) items = parsed;
  } catch { /* unreadable old sale: shown without its products */ }

  const remises = remisesOf(f);
  return {
    total, cancelled, late,
    reference: f.reference.replace(/-\d{4}$/, ""),
    jour:      daysAgo === 0 ? "Aujourd'hui" : daysAgo === 1 ? "Hier" : created.toLocaleDateString("fr-FR"),
    heure:     created.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }),
    article:   items[0]?.nom ?? "",
    autres:    items.length > 1 ? `+ ${items.length - 1} article${items.length > 2 ? "s" : ""}` : "",
    remise:    [remises.remise > 0 && `Remise ${formatPrice(remises.remise)}`, remises.coupon && `Coupon ${remises.coupon.code}`, remises.points && formatPoints(remises.points.nombre)].filter(Boolean).join(", "),
    statut:    retour ? { label: "Retour", color: GREY } : cancelled ? { label: "Annulé", color: RED } : f.statut === "brouillon" ? { label: "Brouillon", color: GREY } : { label: "Validé", color: GREEN },
    origine:   f.source === "site_order" ? "Commande du site" : f.avec_livraison === 1 ? "Livraison" : f.vendu_le ? "Hors ligne" : "",
    paiement:  retour ? { label: f.mode_paiement ? "Remboursé" : "Sur sa dette", color: GREY } : paid ? { label: "Payé", color: GREEN }
      : deposit > 0 ? { label: `Acompte ${total > 0 ? Math.round((deposit / total) * 100) : 0} %`, color: AMBER }
      : { label: "Non payé", color: cancelled ? GREY : RED },
    mode:      paid ? MODES[f.mode_paiement ?? ""] ?? "" : "",
    reste:     !paid && !cancelled ? `Reste ${formatPrice(total - deposit)}` : "",
    echeance:  due ? `${late ? "En retard :" : "Échéance"} ${due.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}` : "",
  };
}

export function Tag({ label, color }: { label: string; color: string }) {
  return <span className={`inline-flex px-2 py-0.5 rounded-[8px] text-xs font-semibold whitespace-nowrap ${color}`}>{label}</span>;
}

const HEADERS = ["Date", "Référence", "Client", "Montant", "Statut", "Paiement", "Vendeur", "Actions"];

export default function VentesTable({ ventes, canEdit, canDelete, canDeliver, canReturn, onView, onEdit, onPrint, onDelete, onDelivered, onReturn }: Props) {
  // A return is final: it can only be opened
  const actionsOf = (f: Facture) => f.source === "retour" ? [] : [
    { label: "Imprimer", icon: Printer, run: () => onPrint(f), show: true },
    { label: "Envoyer le reçu", icon: MessageCircle, run: () => window.open(lienRecu(recuOf(f))!, "_blank", "noopener"),
      show: f.source !== "site_order" && f.statut !== "annule" && lienRecu(recuOf(f)) !== null },
    { label: "Retour ou échange", icon: Undo2, run: () => onReturn(f), show: canReturn && f.source !== "site_order" && f.statut !== "annule" && f.statut !== "brouillon" },
    { label: "Modifier", icon: Pencil, run: () => onEdit(f), show: canEdit && f.statut !== "annule" },
    { label: "Valider la livraison", icon: Truck, run: () => onDelivered(f.order_id!),
      show: canDeliver && f.source === "site_order" && !!f.order_id && f.order_status !== "delivered" && f.order_status !== "cancelled" },
    { label: "Supprimer", icon: Trash2, run: () => onDelete(f), show: canDelete && f.source !== "site_order", danger: true },
  ].filter(a => a.show);

  const actions = (f: Facture) => (
    <div className="flex items-center justify-end gap-0.5" onClick={e => e.stopPropagation()}>
      <button type="button" onClick={() => onView(f)} aria-label={`Voir le détail de ${f.reference}`} title="Voir le détail" className={ICON_BUTTON}>
        <Eye className="w-4 h-4" />
      </button>
      {actionsOf(f).length > 0 && <RowMenu name={f.reference} overline={describe(f).reference} title={f.client_nom} amount={formatPrice(describe(f).total)} actions={actionsOf(f)} />}
    </div>
  );

  const reference = (f: Facture, label: string) => (
    <Link href={`/admin/ventes/${f.id}`} onClick={e => e.stopPropagation()} title={f.reference} className="font-semibold text-slate-900 hover:underline">{label}</Link>
  );

  return (
    <>
      {/* ── Phones, tablets and narrow windows ── */}
      <div className="xl:hidden grid md:grid-cols-2 gap-2">
        {ventes.map(f => {
          const v = describe(f);
          return (
            <div key={f.id} onClick={() => onView(f)}
              className={`min-w-0 bg-white rounded-[12px] shadow-sm p-3.5 cursor-pointer active:bg-slate-50 ${v.cancelled ? "opacity-60" : ""}`}>
              <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                <span className="min-w-0">{v.jour} {v.heure} · {reference(f, v.reference)}</span>
                {/* Validated is the usual case: only the exceptions are worth a tag here */}
                {v.statut.label === "Validé" ? <Tag {...v.paiement} /> : <Tag {...v.statut} />}
              </div>
              <div className="mt-2 flex items-baseline justify-between gap-3">
                <span className="min-w-0 break-words leading-snug font-semibold text-slate-900">{f.client_nom}</span>
                <span className={`shrink-0 text-lg font-bold text-slate-900 tabular-nums ${v.cancelled ? "line-through" : ""}`}>{formatPrice(v.total)}</span>
              </div>
              <div className="flex items-start justify-between gap-3 text-sm text-slate-600">
                <span className="min-w-0 leading-snug"><span className="line-clamp-2 break-words">{v.article}</span>{v.autres}</span>
                <span className="shrink-0 text-right">
                  {v.reste && <span className="block font-semibold text-amber-800">{v.reste}</span>}
                  {v.remise && <span className="block text-xs">{v.remise}</span>}
                </span>
              </div>
              {v.echeance && <p className={`mt-0.5 text-xs ${v.late ? "font-semibold text-red-700" : "text-slate-600"}`}>{v.echeance}</p>}
              <div className="mt-1 flex items-center justify-between gap-2">
                <span className="min-w-0 text-xs text-slate-600">{[f.client_tel, v.mode, v.origine, f.vendeur].filter(Boolean).join(" · ")}</span>
                <span className="shrink-0 -mr-2 -mb-1.5">{actions(f)}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* ── Desktop ── */}
      <div className="hidden xl:block bg-white rounded-[12px] shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-200/70 text-slate-700">
            <tr>
              {HEADERS.map(h => (
                <th key={h} scope="col" className={`px-2.5 2xl:px-4 py-3 text-[13px] font-semibold whitespace-nowrap ${h === "Montant" || h === "Actions" ? "text-right" : "text-left"}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {ventes.map(f => {
              const v = describe(f);
              const cell = "px-2.5 2xl:px-4 py-3 align-top", second = "mt-0.5 text-[13px] text-slate-600";
              return (
                <tr key={f.id} onClick={() => onView(f)} className={`cursor-pointer hover:bg-slate-50 transition-colors ${v.cancelled ? "opacity-60" : ""}`}>
                  <td className={`${cell} whitespace-nowrap`}><p className="font-medium text-slate-900">{v.jour}</p><p className={second}>{v.heure}</p></td>
                  <td className={cell}>
                    {reference(f, v.reference)}
                    <p className={`${second} max-w-40 leading-snug`}><span className="line-clamp-2" title={v.article}>{v.article}</span>{v.autres}</p>
                  </td>
                  <td className={cell}><p className="font-semibold text-slate-900 break-words leading-snug">{f.client_nom}</p><p className={`${second} whitespace-nowrap`}>{f.client_tel}</p></td>
                  <td className={`${cell} text-right whitespace-nowrap`}>
                    <p className={`font-bold text-slate-900 tabular-nums ${v.cancelled ? "line-through" : ""}`}>{formatPrice(v.total)}</p><p className={second}>{v.remise}</p>
                  </td>
                  <td className={cell}><Tag {...v.statut} /><p className={second}>{v.origine}</p></td>
                  <td className={`${cell} whitespace-nowrap`}>
                    <Tag {...v.paiement} />
                    <p className={second}>{v.mode || v.reste}</p>
                    {v.echeance && <p className={`text-xs ${v.late ? "font-semibold text-red-700" : "text-slate-600"}`}>{v.echeance}</p>}
                  </td>
                  <td className={`${cell} text-slate-700 leading-snug`}>{f.vendeur ?? "—"}</td>
                  <td className="px-2 py-2 align-top">{actions(f)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
