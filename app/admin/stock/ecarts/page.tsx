import { AlertTriangle, ArrowRightLeft, Download } from "lucide-react";
import Link from "next/link";
import PageHeader from "@/components/admin/PageHeader";
import { apiGet } from "@/lib/api";
import { getSetting } from "@/lib/admin-db";
import { MOBILE_CARDS } from "@/components/admin/mobileCards";

export const metadata = { title: "Écarts de stock" };

const formatDate = (value?: string | null) => {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

export default async function StockDriftPage() {
  let items: any[] = [];
  try {
    const res = await apiGet<{ items: any[] }>('/api/admin/stock/ecarts');
    items = res.items ?? [];
  } catch {
    items = [];
  }

  const threshold = Number((await getSetting("stock_drift_alert_threshold")) || "5");
  const positiveCount = items.filter((item) => Number(item.ecart ?? 0) > 0).length;
  const negativeCount = items.filter((item) => Number(item.ecart ?? 0) < 0).length;
  const criticalCount = items.filter((item) => Math.abs(Number(item.ecart ?? 0)) >= threshold).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Écarts de stock"
        subtitle="Produits dont le stock réel diffère de la dernière valeur enregistrée"
        accent="amber"
      />

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="text-sm text-slate-600">
          Seuil d’alerte actif : <span className="font-bold text-slate-900">{threshold}</span>
        </div>
        <a
          href="/api/admin/stock/ecarts/export"
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-brand-300 hover:text-brand-700"
        >
          <Download className="w-4 h-4" />
          Exporter CSV
        </a>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-slate-400">Total</p>
          <p className="mt-3 text-2xl font-bold text-slate-900 tabular-nums">{items.length}</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-slate-400">Positifs</p>
          <p className="mt-3 text-2xl font-bold text-emerald-700 tabular-nums">{positiveCount}</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-slate-400">Négatifs</p>
          <p className="mt-3 text-2xl font-bold text-amber-700 tabular-nums">{negativeCount}</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-slate-400">Critiques</p>
          <p className="mt-3 text-2xl font-bold text-red-700 tabular-nums">{criticalCount}</p>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className={`${MOBILE_CARDS} min-w-full text-sm`}>
            <thead className="bg-slate-50 text-left text-slate-600 uppercase tracking-wider text-[11px]">
              <tr>
                <th className="px-4 py-3">Produit</th>
                <th className="px-4 py-3">Référence</th>
                <th className="px-4 py-3">Stock actuel</th>
                <th className="px-4 py-3">Dernière valeur</th>
                <th className="px-4 py-3">Écart</th>
                <th className="px-4 py-3">Dernier mouvement</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    <div className="flex flex-col items-center gap-2">
                      <ArrowRightLeft className="w-8 h-8 text-slate-300" />
                      <span>Aucun écart détecté.</span>
                    </div>
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.produit_id} className="border-t border-slate-200">
                    <td data-primary className="px-4 py-3">
                      <div className="font-semibold text-slate-800">{item.nom_produit}</div>
                    </td>
                    <td data-label="Référence" className="px-4 py-3 text-slate-600">{item.reference ?? "—"}</td>
                    <td data-label="Stock actuel" className="px-4 py-3 font-bold text-slate-900 tabular-nums">{item.stock_actuel}</td>
                    <td data-label="Dernière valeur" className="px-4 py-3 text-slate-600 tabular-nums">{item.stock_derniere_valeur}</td>
                    <td data-label="Écart" className="px-4 py-3">
                      <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${Math.abs(item.ecart) > 0 ? "bg-amber-100 text-amber-700" : "bg-emerald-100 text-emerald-700"}`}>
                        {item.ecart > 0 ? "+" : ""}{item.ecart}
                      </span>
                    </td>
                    <td data-label="Dernier mouvement" className="px-4 py-3 text-slate-600">
                      <div>{item.last_movement_type ?? "—"}</div>
                      <div className="text-xs text-slate-400">{formatDate(item.last_movement_at)}</div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
