import AccessDenied from "@/components/admin/AccessDenied";
import { adminCan } from "@/lib/admin-session";

/** Covers the inbox and each conversation. The API checks the same permission. */
export default async function WhatsappLayout({ children }: { children: React.ReactNode }) {
  if (!await adminCan("boutique", "whatsapp")) return <AccessDenied title="WhatsApp" permission="WhatsApp" />;
  return children;
}
