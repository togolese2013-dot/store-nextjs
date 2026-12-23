import PageHeader from "@/components/admin/PageHeader";
import StockApprovalManager from "@/components/admin/StockApprovalManager";
import { getStockApprovalHistory } from "@/lib/admin-db";
import { MOBILE_CARDS } from "@/components/admin/mobileCards";

export const metadata = { title: "Approbations stock" };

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

export default async function PendingStockPage() {
  const history = await getStockApprovalHistory(10);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Approbations de stock"
        subtitle="Validez ou rejetez les mouvements saisis par les équipes opérationnelles"
        accent="brand"
      />

      <StockApprovalManager />

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-lg font-bold text-slate-900">Historique des validations</h2>
        </div>

        <div className="overflow-x-auto">
          <table className={`${MOBILE_CARDS} min-w-full text-sm`}>
            <thead className="bg-slate-50 text-left text-slate-600 uppercase tracking-wider text-[11px]">
              <tr>
                <th className="px-4 py-3">Produit</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Qté</th>
                <th className="px-4 py-3">Décision</th>
                <th className="px-4 py-3">Validé par</th>
                <th className="px-4 py-3">Date</th>
              </tr>
            </thead>
            <tbody>
              {history.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">Aucun historique pour le moment.</td>
                </tr>
              ) : (
                history.map((item) => (
                  <tr key={item.id} className="border-t border-slate-200">
                    <td data-primary className="px-4 py-3 font-semibold text-slate-800">{item.nom_produit ?? "Produit"}</td>
                    <td data-label="Type" className="px-4 py-3 text-slate-600">{item.type}</td>
                    <td data-label="Qté" className="px-4 py-3 font-bold text-slate-900">{item.quantite}</td>
                    <td data-label="Décision" className="px-4 py-3">
                      <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${item.status === 'approved' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                        {item.status === 'approved' ? 'Approuvé' : 'Rejeté'}
                      </span>
                    </td>
                    <td data-label="Validé par" className="px-4 py-3 text-slate-600">{item.action_by ?? '—'}</td>
                    <td data-label="Date" className="px-4 py-3 text-slate-600">{formatDate(item.approved_at ?? item.created_at)}</td>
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
