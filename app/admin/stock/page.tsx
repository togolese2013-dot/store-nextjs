import Link from "next/link";
import { BarChart3, ShieldCheck, AlertTriangle, ArrowRight, PackageCheck } from "lucide-react";
import PageHeader from "@/components/admin/PageHeader";
import { apiGet } from "@/lib/api";
import { getSetting } from "@/lib/admin-db";

export const metadata = { title: "Suivi de stock" };

export default async function StockPage() {
  const [pendingRes, driftRes] = await Promise.all([
    apiGet<{ items: any[] }>('/api/admin/stock/pending').catch(() => ({ items: [] })),
    apiGet<{ items: any[] }>('/api/admin/stock/ecarts').catch(() => ({ items: [] })),
  ]);

  const pendingCount = pendingRes.items?.length ?? 0;
  const driftItems = (driftRes.items ?? []) as any[];
  const driftCount = driftItems.length;
  const threshold = Number((await getSetting("stock_drift_alert_threshold")) || "5");
  const criticalDrifts = driftItems.filter((item) => Math.abs(Number(item.ecart ?? 0)) >= threshold).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Suivi de stock"
        subtitle="Synthèse des approbations, écarts et alertes de stock"
        accent="brand"
      />

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Link href="/admin/stock/pending" className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm hover:border-emerald-300 transition-colors">
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-slate-400">Approbations</p>
            <ShieldCheck className="w-7 h-7 text-emerald-500 opacity-20" />
          </div>
          <p className="text-3xl font-bold text-slate-900 tabular-nums">{pendingCount}</p>
          <p className="mt-2 text-sm text-slate-500">Mouvements en attente</p>
        </Link>

        <Link href="/admin/stock/ecarts" className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm hover:border-amber-300 transition-colors">
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-slate-400">Écarts</p>
            <AlertTriangle className="w-7 h-7 text-amber-500 opacity-20" />
          </div>
          <p className="text-3xl font-bold text-slate-900 tabular-nums">{driftCount}</p>
          <p className="mt-2 text-sm text-slate-500">Produits avec différence détectée</p>
        </Link>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-slate-400">Critiques</p>
            <AlertTriangle className="w-7 h-7 text-red-500 opacity-20" />
          </div>
          <p className="text-3xl font-bold text-slate-900 tabular-nums">{criticalDrifts}</p>
          <p className="mt-2 text-sm text-slate-500">Écarts supérieurs ou égaux à {threshold}</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-slate-400">État</p>
            <PackageCheck className="w-7 h-7 text-brand-500 opacity-20" />
          </div>
          <p className="text-3xl font-bold text-slate-900 tabular-nums">{pendingCount === 0 && driftCount === 0 ? "OK" : "À surveiller"}</p>
          <p className="mt-2 text-sm text-slate-500">Contrôle global du stock</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-bold text-slate-900">Actions rapides</h2>
            <BarChart3 className="w-5 h-5 text-slate-400" />
          </div>
          <div className="space-y-3">
            <Link href="/admin/stock/pending" className="flex items-center justify-between rounded-xl border border-slate-200 p-3 hover:border-emerald-300 hover:bg-emerald-50 transition-colors">
              <span className="font-medium text-slate-700">Gérer les approbations</span>
              <ArrowRight className="w-4 h-4 text-slate-500" />
            </Link>
            <Link href="/admin/stock/ecarts" className="flex items-center justify-between rounded-xl border border-slate-200 p-3 hover:border-amber-300 hover:bg-amber-50 transition-colors">
              <span className="font-medium text-slate-700">Voir les écarts de stock</span>
              <ArrowRight className="w-4 h-4 text-slate-500" />
            </Link>
            <Link href="/admin/products" className="flex items-center justify-between rounded-xl border border-slate-200 p-3 hover:border-brand-300 hover:bg-brand-50 transition-colors">
              <span className="font-medium text-slate-700">Retour au catalogue</span>
              <ArrowRight className="w-4 h-4 text-slate-500" />
            </Link>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-bold text-slate-900">Niveau de vigilance</h2>
            <AlertTriangle className="w-5 h-5 text-amber-500" />
          </div>
          <p className="text-sm text-slate-600 leading-6">
            {pendingCount === 0 && driftCount === 0
              ? "Aucune anomalie détectée. Le stock est stable pour le moment."
              : "Des mouvements sont en attente d’approbation et/ou des écarts sont observés. Une vérification admin est recommandée."}
          </p>
        </div>
      </div>
    </div>
  );
}
