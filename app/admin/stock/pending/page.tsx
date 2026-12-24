import StockApprovalManager, { type Decision } from "@/components/admin/StockApprovalManager";
import { getStockApprovalHistory } from "@/lib/admin-db";

export const metadata = { title: "Approbations stock" };

export default async function PendingStockPage() {
  const history = await getStockApprovalHistory(10).catch(() => null);
  return (
    <StockApprovalManager history={history && history.map((h): Decision => ({
      id: h.id, nom_produit: h.nom_produit, type: h.type, quantite: h.quantite, status: h.status, action_by: h.action_by,
      date: new Date(h.approved_at ?? h.created_at).toISOString(),
    }))} />
  );
}
