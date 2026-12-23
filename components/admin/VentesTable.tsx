"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Eye, MoreVertical, Pencil, Printer, Trash2, Truck } from "lucide-react";
import type { Facture, FactureItem } from "@/lib/admin-db";
import { formatPrice } from "@/lib/utils";

interface Props {
  ventes:      Facture[];
  canEdit:     boolean;
  canDelete:   boolean;
  canDeliver:  boolean;
  onView:      (f: Facture) => void;
  onEdit:      (f: Facture) => void;
  onPrint:     (f: Facture) => void;
  onDelete:    (f: Facture) => void;
  onDelivered: (orderId: number) => void;
}

const MODES: Record<string, string> = {
  especes: "Espèces", mix_by_yas: "Mix by Yas", tmoney: "Mix by Yas", yas_direct: "Mix by Yas",
  moov_money: "Moov Money", moov_direct: "Moov Money", virement_bancaire: "Virement", virement: "Virement",
};

export const GREEN = "bg-emerald-100 text-emerald-800", AMBER = "bg-amber-100 text-amber-800";
export const RED   = "bg-red-100 text-red-800",         GREY  = "bg-slate-200/70 text-slate-700";

/** Everything a row shows, worked out once for the table and the phone cards. */
function describe(f: Facture) {
  const total     = f.source === "site_order" ? Math.max(0, (f.sous_total ?? f.total) - (f.coupon_remise ?? 0)) : f.total;
  const cancelled = f.statut === "annule";
  const paid      = f.statut === "paye" || f.statut_paiement === "paye_total" || f.statut_paiement === "paye";
  const deposit   = !paid && f.statut_paiement === "acompte" ? Number(f.montant_acompte ?? 0) : 0;

  const created = new Date(f.created_at);
  const daysAgo = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(created).setHours(0, 0, 0, 0)) / 864e5);
  const due     = !paid && !cancelled && f.date_echeance ? new Date(f.date_echeance) : null;
  const late    = due !== null && due.setHours(23, 59, 59) < Date.now();

  let items: FactureItem[] = [];
  try {
    const parsed: unknown = typeof f.items === "string" ? JSON.parse(f.items) : f.items;
    if (Array.isArray(parsed)) items = parsed;
  } catch { /* unreadable old sale: shown without its products */ }

  return {
    total, cancelled, late,
    reference: f.reference.replace(/-\d{4}$/, ""),
    jour:      daysAgo === 0 ? "Aujourd'hui" : daysAgo === 1 ? "Hier" : created.toLocaleDateString("fr-FR"),
    heure:     created.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }),
    article:   items[0]?.nom ?? "",
    autres:    items.length > 1 ? `+ ${items.length - 1} article${items.length > 2 ? "s" : ""}` : "",
    remise:    Number(f.remise) > 0 ? `Remise ${formatPrice(f.remise)}` : "",
    statut:    cancelled ? { label: "Annulé", color: RED } : f.statut === "brouillon" ? { label: "Brouillon", color: GREY } : { label: "Validé", color: GREEN },
    origine:   f.source === "site_order" ? "Commande du site" : f.avec_livraison === 1 ? "Livraison" : "",
    paiement:  paid ? { label: "Payé", color: GREEN }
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

export const ICON_BUTTON = "w-9 h-9 inline-flex items-center justify-center rounded-[10px] text-slate-600 hover:bg-slate-200/70 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 aria-expanded:bg-emerald-800 aria-expanded:text-white";
const HEADERS = ["Date", "Référence", "Client", "Montant", "Statut", "Paiement", "Vendeur", "Actions"];
const MENU_WIDTH = 264;

export default function VentesTable({ ventes, canEdit, canDelete, canDeliver, onView, onEdit, onPrint, onDelete, onDelivered }: Props) {
  // Fixed position: the table scrolls sideways and would cut a menu placed inside it
  // On phones ("sheet") it slides over the bottom of the screen instead.
  const [menu, setMenu] = useState<{ vente: Facture; left: number; top?: number; bottom?: number; sheet: boolean } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const opener  = useRef<HTMLButtonElement | null>(null);

  const actionsOf = useCallback((f: Facture) => [
    { label: "Voir le détail", icon: Eye, run: () => onView(f), show: true },
    { label: "Modifier", icon: Pencil, run: () => onEdit(f), show: canEdit && f.statut !== "annule" },
    { label: "Valider la livraison", icon: Truck, run: () => onDelivered(f.order_id!),
      show: canDeliver && f.source === "site_order" && !!f.order_id && f.order_status !== "delivered" && f.order_status !== "cancelled" },
    { label: "Supprimer", icon: Trash2, run: () => onDelete(f), show: canDelete && f.source !== "site_order", danger: true },
  ].filter(a => a.show), [canEdit, canDelete, canDeliver, onView, onEdit, onDelete, onDelivered]);

  function toggleMenu(e: React.MouseEvent<HTMLButtonElement>, vente: Facture) {
    if (menu?.vente.id === vente.id) { setMenu(null); return; }
    const box    = e.currentTarget.getBoundingClientRect();
    const height = actionsOf(vente).length * 42 + 90; // rows, sale reminder, separators and padding
    opener.current = e.currentTarget;
    setMenu({
      vente,
      sheet: window.innerWidth < 768,
      left: Math.max(8, Math.min(box.right, window.innerWidth - 8) - MENU_WIDTH),
      ...(box.bottom + height + 8 > window.innerHeight && box.top > height
        ? { bottom: window.innerHeight - box.top + 4 }
        : { top: box.bottom + 4 }),
    });
  }

  useEffect(() => {
    if (!menu) return;
    // The sheet takes the focus itself, so that no action looks already chosen
    if (menu.sheet) menuRef.current?.focus({ preventScroll: true });
    else menuRef.current?.querySelector("button")?.focus({ preventScroll: true });
    const close     = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { close(); opener.current?.focus(); }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const buttons = [...(menuRef.current?.querySelectorAll("button") ?? [])];
      const next    = buttons.indexOf(document.activeElement as HTMLButtonElement) + (e.key === "ArrowDown" ? 1 : -1);
      buttons[(next + buttons.length) % buttons.length]?.focus();
    };
    document.addEventListener("keydown", onKey);
    if (!menu.sheet) {
      window.addEventListener("scroll", close, true);
      window.addEventListener("resize", close);
    }
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [menu]);

  const actions = (f: Facture) => (
    <div className="flex items-center justify-end gap-0.5" onClick={e => e.stopPropagation()}>
      <button type="button" onClick={() => onPrint(f)} aria-label={`Imprimer ${f.reference}`} title="Imprimer" className={ICON_BUTTON}>
        <Printer className="w-4 h-4" />
      </button>
      <button type="button" onClick={e => toggleMenu(e, f)} aria-label={`Actions pour ${f.reference}`} title="Plus d'actions"
        aria-haspopup="menu" aria-expanded={menu?.vente.id === f.id} className={ICON_BUTTON}>
        <MoreVertical className="w-4 h-4" />
      </button>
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

      {menu && (
        <>
          {/* Catches the closing click, which would otherwise open the sale underneath */}
          <div className={`fixed inset-0 z-50 ${menu.sheet ? "bg-slate-900/50" : ""}`} onClick={() => setMenu(null)} />
          <div ref={menuRef} role="menu" tabIndex={-1} aria-label={`Actions pour ${menu.vente.reference}`}
            style={menu.sheet ? undefined : { left: menu.left, top: menu.top, bottom: menu.bottom, width: MENU_WIDTH }}
            className={`fixed z-50 bg-white shadow-xl focus:outline-none ${menu.sheet
              ? "inset-x-0 bottom-0 rounded-t-[18px] px-3 pt-2.5 pb-[max(1rem,env(safe-area-inset-bottom))]"
              : "rounded-[12px] p-1.5"}`}>
            {menu.sheet && <div aria-hidden="true" className="w-10 h-1 mx-auto mb-2 rounded-full bg-slate-300" />}
            <div className="px-2.5 pt-1.5 pb-2">
              <p className="text-xs text-slate-600">{describe(menu.vente).reference}</p>
              <p className={`flex gap-1 font-semibold text-slate-900 ${menu.sheet ? "text-base" : "text-sm"}`}>
                <span className="truncate">{menu.vente.client_nom}</span>
                <span className="shrink-0">· {formatPrice(describe(menu.vente).total)}</span>
              </p>
            </div>
            {actionsOf(menu.vente).map((a, i) => (
              <div key={a.label} role="none">
                {(i === 0 || a.danger) && <div aria-hidden="true" className="h-px mx-1 my-1 bg-slate-200" />}
                <button type="button" role="menuitem" onClick={() => { setMenu(null); a.run(); }}
                  className={`w-full flex items-center gap-2.5 px-2.5 rounded-[9px] font-medium text-left transition-colors focus:outline-none ${menu.sheet ? "h-[52px] text-[15px]" : "h-[42px] text-sm"} ${a.danger
                    ? "text-red-700 hover:bg-red-50 focus:bg-red-50"
                    : "text-slate-700 hover:bg-emerald-100 hover:text-emerald-800 focus:bg-emerald-100 focus:text-emerald-800"}`}>
                  {menu.sheet ? (
                    <span className={`w-8 h-8 shrink-0 inline-flex items-center justify-center rounded-[9px] ${a.danger ? "bg-red-100 text-red-700" : "bg-emerald-100 text-emerald-800"}`}>
                      <a.icon className="w-[18px] h-[18px]" />
                    </span>
                  ) : <a.icon className="w-[18px] h-[18px] shrink-0" />}
                  {a.label}
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}
