import { redirect } from "next/navigation";
import CreancesManager from "@/components/admin/CreancesManager";
import { adminCan } from "@/lib/admin-session";

export const metadata = { title: "Créances" };
export const dynamic  = "force-dynamic";

export default async function CreancesPage() {
  const [canView, canCollect] = await Promise.all([
    adminCan("boutique", "creances"),
    adminCan("boutique", "add_paiement"),
  ]);
  if (!canView) redirect("/admin");

  return <CreancesManager canCollect={canCollect} />;
}
