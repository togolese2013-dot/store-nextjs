import { getClientSettings, getSetting } from "@/lib/admin-db";
import WhatsAppAPISettingsForm from "@/components/admin/WhatsAppAPISettingsForm";
import AdminZonePage from "@/components/admin/AdminZonePage";
import { MessageCircle } from "lucide-react";

export const metadata = { title: "WhatsApp Cloud API" };

export default async function WhatsAppAPIPage() {
  // The access token itself never leaves the server, only whether there is one
  const [settings, token, verifyToken] = await Promise.all([
    getClientSettings(),
    getSetting("wa_access_token"),
    getSetting("wa_webhook_verify_token"),
  ]);
  return (
    <AdminZonePage
      title="WhatsApp Cloud API"
      description="Connectez votre compte Meta Business pour recevoir et envoyer des messages WhatsApp."
      icon={MessageCircle}
      iconClass="bg-emerald-100 text-emerald-700"
      maxWidth="3xl"
    >
      <WhatsAppAPISettingsForm settings={settings} verifyToken={verifyToken} hasToken={!!token} />
    </AdminZonePage>
  );
}
