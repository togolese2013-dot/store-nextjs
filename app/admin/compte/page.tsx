import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import CompteDoubleAuth from "@/components/admin/CompteDoubleAuth";
import CompteNotifications from "@/components/admin/CompteNotifications";
import InstallerApp from "@/components/admin/InstallerApp";
import PageHeader from "@/components/admin/PageHeader";
import { SECONDARY } from "@/components/admin/ui";
import { getAdminSession } from "@/lib/auth";
import { compteAppareil } from "@/lib/notifications-appareil";

export const metadata = { title: "Mon compte" };

export default async function ComptePage() {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");
  return (
    // Without the side menu (see AdminShell): the arrow is the way back
    <main className="min-h-screen bg-slate-50 p-4 sm:p-6 lg:p-8">
      <div className="mx-auto max-w-2xl space-y-4">
        <PageHeader title="Mon compte" subtitle={session.nom}
          extra={<Link href="/admin" className={SECONDARY}><ChevronLeft className="w-4 h-4" /> Accueil</Link>} />
        <InstallerApp />
        <CompteNotifications compte={compteAppareil(session.role, session.id)} />
        <CompteDoubleAuth />
      </div>
    </main>
  );
}
