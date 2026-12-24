"use client";

import Link from "next/link";
import { AlertTriangle, ArrowRight, CircleAlert, ShieldCheck } from "lucide-react";
import { Erreur } from "@/components/admin/Fenetre";
import PageHeader from "@/components/admin/PageHeader";
import { Carte } from "@/components/admin/VentesStats";
import { CARD } from "@/components/admin/ui";

interface Props {
  /** null: not readable, or not allowed for this account */
  pending:   number | null;
  drifts:    number | null;
  critical:  number;
  threshold: number;
}

const LINKS = [
  { href: "/admin/stock/pending", label: "Approbations",      detail: "Valider les mouvements saisis par l'équipe" },
  { href: "/admin/stock/ecarts",  label: "Écarts de stock",   detail: "Produits dont le stock ne suit pas les mouvements" },
  { href: "/admin/products",      label: "Tous les produits", detail: "Stock du magasin et mouvements" },
];
const LINK = "mt-1 inline-block text-xs text-slate-500 underline underline-offset-2 hover:text-slate-800";

export default function StockSuivi({ pending, drifts, critical, threshold }: Props) {
  const known = pending !== null && drifts !== null;
  const ok    = known && pending === 0 && drifts === 0;
  const todo  = [
    pending ? `${pending} mouvement${pending > 1 ? "s" : ""} à valider` : "",
    drifts  ? `${drifts} écart${drifts > 1 ? "s" : ""} à vérifier` : "",
  ].filter(Boolean).join(" et ");

  return (
    <div className="space-y-5">
      <PageHeader title="Suivi de stock" />
      {!known && <Erreur message="Une partie des chiffres n'a pas pu être lue." />}

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2 sm:gap-3">
        <div className="bg-emerald-800 text-white rounded-[12px] p-4 sm:p-5">
          <p className="text-sm text-emerald-100">État du stock</p>
          <p className="mt-0.5 text-3xl font-bold">{ok ? "Tout est bon" : todo ? "À surveiller" : "Inconnu"}</p>
          <p className="mt-1 text-sm text-emerald-100">{ok ? "Aucun mouvement en attente, aucun écart." : todo ? `${todo}.` : "Réessayez dans un instant."}</p>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3">
          <Carte title="À valider" icon={ShieldCheck} value={String(pending ?? "—")} color={pending ? "text-amber-800" : undefined}><Link href="/admin/stock/pending" className={LINK}>Voir les demandes</Link></Carte>
          <Carte title="Écarts" icon={AlertTriangle} value={String(drifts ?? "—")} color={drifts ? "text-amber-800" : undefined}><Link href="/admin/stock/ecarts" className={LINK}>Voir les écarts</Link></Carte>
          <Carte title="Écarts importants" icon={CircleAlert} value={drifts === null ? "—" : String(critical)} color={critical ? "text-red-700" : undefined}><p className="mt-1 text-xs text-slate-500">{threshold} unités ou plus</p></Carte>
        </div>
      </div>

      <nav aria-label="Pages du stock" className={`${CARD} divide-y divide-slate-100 overflow-hidden`}>
        {LINKS.map(l => (
          <Link key={l.href} href={l.href} className="flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-slate-50 transition-colors focus:outline-none focus-visible:bg-emerald-100">
            <span className="min-w-0"><span className="block text-sm font-semibold text-slate-900">{l.label}</span><span className="block text-xs text-slate-600">{l.detail}</span></span>
            <ArrowRight className="w-4 h-4 shrink-0 text-slate-500" />
          </Link>
        ))}
      </nav>
    </div>
  );
}
