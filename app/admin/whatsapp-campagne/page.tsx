import AccessDenied from "@/components/admin/AccessDenied";
import CampagneWaManager from "@/components/admin/CampagneWaManager";
import { adminCan } from "@/lib/admin-session";

export const metadata = { title: "Campagne WhatsApp" };

export default async function CampagneWaPage() {
  if (!await adminCan("boutique", "whatsapp-campagne")) {
    return <AccessDenied title="Campagne WhatsApp" permission="Campagnes WhatsApp" />;
  }
  return <CampagneWaManager />;
}
