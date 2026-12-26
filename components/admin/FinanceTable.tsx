"use client";

import { useRouter } from "next/navigation";
import { Eye, Pencil, Trash2 } from "lucide-react";
import type { FinanceEntry } from "@/lib/admin-db";
import { formatPrice } from "@/lib/utils";
import RowMenu from "@/components/admin/RowMenu";
import { AMBER, GREEN, GREY, Tag } from "@/components/admin/VentesTable";

export const COMPTES: Record<string, string> = {
  especes: "Espèces", mix_by_yas: "Mix by Yas", moov_money: "Moov Money", virement_bancaire: "Virement bancaire",
};
export const compteLabel = (mode: string | null) => (mode === "tmoney" ? COMPTES.mix_by_yas : COMPTES[mode ?? "especes"] ?? "Espèces");

const isoDay = (offset = 0) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10); // Lomé is on UTC all year

export function jourLabel(value: string): string {
  const iso = value.slice(0, 10);
  if (iso === isoDay()) return "Aujourd'hui";
  if (iso === isoDay(-1)) return "Hier";
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("fr-FR", { timeZone: "UTC" });
}

interface Props {
  items:      FinanceEntry[];
  canCorrect: boolean;
  onEdit:     (e: FinanceEntry) => void;
  onDelete:   (e: FinanceEntry) => void;
}

export default function FinanceTable({ items, canCorrect, onEdit, onDelete }: Props) {
  const router  = useRouter();
  const type    = items[0]?.type;
  const headers = ["Date", "Description", ...(type === "depense" ? ["Catégorie"] : []), type === "transfert" ? "De → vers" : "Compte", "Montant", ...(canCorrect ? ["Actions"] : [])];

  const describe = (e: FinanceEntry) => ({
    jour:    jourLabel(e.date_entree),
    // Typed on another day than the one it counts for: the hour would mislead
    heure:   e.created_at.slice(0, 10) === e.date_entree.slice(0, 10)
      ? new Date(e.created_at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" }) : "",
    texte:   e.description?.trim() || "Sans description",
    compte:  e.caisse_destination ? `${e.mode_paiement === "especes" ? "Caisse principale" : compteLabel(e.mode_paiement)} → ${e.caisse_nom?.trim() || "Vendeur"}`
      : e.type === "transfert" && e.mode_paiement === "especes" && e.compte_destination === "especes" ? "Vendeur → Caisse principale"
      : e.type === "transfert" ? `${compteLabel(e.mode_paiement)} → ${compteLabel(e.compte_destination)}` : compteLabel(e.mode_paiement),
    montant: `${e.type === "depense" ? "− " : e.type === "transfert" ? "" : "+ "}${formatPrice(e.montant)}`,
    color:   e.type === "depense" ? "text-red-700" : e.type === "transfert" ? "text-slate-900" : "text-emerald-700",
  });
  const categorie = (e: FinanceEntry) => <Tag label={e.categorie || "À classer"} color={e.categorie ? GREY : AMBER} />;
  const encaissement = <Tag label="Encaissement" color={GREEN} />;
  const menu = (e: FinanceEntry) => (
    <RowMenu name={e.reference} overline={e.reference} title={describe(e).texte} amount={formatPrice(e.montant)}
      // The payment belongs to its sale: changing it here would leave the sale paid without the money
      actions={e.encaissement ? [{ label: "Voir la vente", icon: Eye, run: () => router.push(`/admin/ventes/${e.facture_id}`) }] : [
        ...(e.type === "transfert" ? [] : [{ label: "Modifier", icon: Pencil, run: () => onEdit(e) }]),
        { label: "Supprimer", icon: Trash2, run: () => onDelete(e), danger: true },
      ]} />
  );
  const cell = "px-2.5 2xl:px-4 py-3 align-top", second = "mt-0.5 text-[13px] text-slate-600";

  return (
    <>
      {/* ── Phones, tablets and narrow windows ── */}
      <div className="xl:hidden grid md:grid-cols-2 gap-2">
        {items.map(e => {
          const v = describe(e);
          return (
            <div key={e.id} className="min-w-0 bg-white rounded-[12px] shadow-sm p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                <span className="min-w-0">{v.jour} {v.heure} · {v.compte}</span>
                {e.type === "depense" && categorie(e)}{e.encaissement && encaissement}
              </div>
              <div className="mt-2 flex items-baseline justify-between gap-3">
                <span className="min-w-0 break-words leading-snug font-semibold text-slate-900">{v.texte}</span>
                <span className={`shrink-0 text-lg font-bold tabular-nums ${v.color}`}>{v.montant}</span>
              </div>
              <div className="mt-1 flex items-center justify-between gap-2">
                <span className="min-w-0 text-xs text-slate-600">{e.admin_nom}</span>
                {canCorrect && <span className="shrink-0 -mr-2 -mb-1.5">{menu(e)}</span>}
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
              {headers.map(h => (
                <th key={h} scope="col" className={`px-2.5 2xl:px-4 py-3 text-[13px] font-semibold whitespace-nowrap ${h === "Montant" || h === "Actions" ? "text-right" : "text-left"}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.map(e => {
              const v = describe(e);
              return (
                <tr key={e.id} className="hover:bg-slate-50 transition-colors">
                  <td className={`${cell} whitespace-nowrap`}><p className="font-medium text-slate-900">{v.jour}</p><p className={second}>{v.heure}</p></td>
                  <td className={cell}>
                    <p title={e.reference} className="max-w-xl font-semibold text-slate-900 break-words leading-snug">{v.texte}</p>
                    <p className={`${second} flex flex-wrap items-center gap-2`}>{e.admin_nom}{e.encaissement && encaissement}</p>
                  </td>
                  {type === "depense" && <td className={cell}>{categorie(e)}</td>}
                  <td className={`${cell} text-slate-700 whitespace-nowrap`}>{v.compte}</td>
                  <td className={`${cell} text-right font-bold tabular-nums whitespace-nowrap ${v.color}`}>{v.montant}</td>
                  {canCorrect && <td className="px-2 py-2 align-top text-right">{menu(e)}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
