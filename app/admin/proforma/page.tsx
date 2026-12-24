import { apiGet } from "@/lib/api";
import AccessDenied from "@/components/admin/AccessDenied";
import ProformaManager from "@/components/admin/ProformaManager";
import type { Devis } from "@/lib/admin-db";
import { adminCan } from "@/lib/admin-session";

export const metadata = { title: "Proforma" };
export const dynamic  = "force-dynamic";

export default async function ProformaPage() {
  if (!await adminCan("boutique", "proforma")) return <AccessDenied title="Proforma" permission="Proforma" />;

  const canSell = await adminCan("boutique", "create_vente");
  try {
    const res = await apiGet<{ items: Devis[]; total: number }>("/api/admin/ventes/devis?limit=25");
    return <ProformaManager initialDevis={res.items} initialTotal={res.total} canSell={canSell} />;
  } catch {
    return <ProformaManager initialDevis={[]} initialTotal={0} canSell={canSell} />;
  }
}
