import { redirect } from "next/navigation";
import CompteDoubleAuth from "@/components/admin/CompteDoubleAuth";
import CompteNotifications from "@/components/admin/CompteNotifications";
import PageHeader from "@/components/admin/PageHeader";
import { getAdminSession } from "@/lib/auth";

export const metadata = { title: "Mon compte" };

export default async function ComptePage() {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");
  return (
    <div className="space-y-4 max-w-2xl">
      <PageHeader title="Mon compte" subtitle={session.nom} />
      <CompteNotifications />
      <CompteDoubleAuth />
    </div>
  );
}
