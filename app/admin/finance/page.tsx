import { apiGet } from "@/lib/api";
import CaisseVendeur from "@/components/admin/CaisseVendeur";
import { hasCaisse } from "@/lib/caisse-acces";
import { hasPageAccess } from "@/lib/admin-permissions";
import FinanceManager from "@/components/admin/FinanceManagerClient";
import { getAdminSessionFromCookie } from "@/lib/admin-session";
import type { FinanceData } from "@/components/admin/FinanceManager";

export const metadata = { title: "Finance" };
export const dynamic  = "force-dynamic";

export default async function FinancePage() {
  const session = await getAdminSessionFromCookie();

  // A seller only sees their own till (checked again by the API)
  if (session && hasCaisse(session.role, session.permissions)) {
    return <CaisseVendeur canDepenser={hasPageAccess(session.role, session.permissions, "boutique", "finance")} />;
  }

  if (!["super_admin", "admin"].includes(session?.role ?? "")) {
    return (
      <div className="space-y-5">
        <h1 className="text-xl font-bold text-slate-900">Finances</h1>
        <p className="text-sm text-slate-500">Vous n&apos;avez pas accès à cette page. Demandez le droit « Finance » à un administrateur.</p>
      </div>
    );
  }

  try {
    // Same view as the one the page opens on: expenses of the current month
    const today = new Date().toISOString().slice(0, 10);
    const data  = await apiGet<FinanceData>(`/api/admin/finance?type=depense&du=${today.slice(0, 7)}-01&au=${today}&limit=50`);

    return (
      <FinanceManager
        initialData={data}
        canCorrect
        canClose
      />
    );
  } catch (err) {
    return (
      <div className="space-y-4 max-w-xl">
        <h1 className="font-display font-800 text-2xl text-slate-900">Finances</h1>
        <div className="bg-red-50 border border-red-200 rounded-2xl p-6 text-red-700">
          <p className="font-bold mb-2">Erreur de chargement</p>
          <code className="block bg-red-100 text-red-900 px-4 py-2 rounded-xl font-mono text-xs whitespace-pre-wrap">
            {err instanceof Error ? err.message : String(err)}
          </code>
        </div>
      </div>
    );
  }
}
