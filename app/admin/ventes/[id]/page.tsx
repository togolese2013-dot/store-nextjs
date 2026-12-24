import { apiGet } from "@/lib/api";
import { notFound } from "next/navigation";
import FactureDetailPage from "@/components/admin/FactureDetailPage";
import { adminCan } from "@/lib/admin-session";
import type { Facture } from "@/lib/admin-db";

export const dynamic = "force-dynamic";

export default async function VenteDetailPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ encaisser?: string }>;
}) {
  const [{ id }, { encaisser }] = await Promise.all([params, searchParams]);
  const [canAddPaiement, canReturn, canCreate] = await Promise.all([
    adminCan("boutique", "add_paiement"), adminCan("boutique", "retour_vente"), adminCan("boutique", "create_vente"),
  ]);
  try {
    const facture = await apiGet<Facture>(`/api/admin/ventes/factures/${id}`);
    if (!facture) return notFound();
    return <FactureDetailPage facture={facture} canAddPaiement={canAddPaiement} canReturn={canReturn} canCreate={canCreate} openPayment={encaisser === "1"} />;
  } catch {
    return notFound();
  }
}
