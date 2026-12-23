import { apiGet } from "@/lib/api";
import FinanceManager from "@/components/admin/FinanceManagerClient";
import ClotureCaisse from "@/components/admin/ClotureCaisse";
import { adminCan, getAdminSessionFromCookie } from "@/lib/admin-session";
import type FinanceManagerType from "@/components/admin/FinanceManager";

export const metadata = { title: "Finance" };
export const dynamic  = "force-dynamic";

export default async function FinancePage() {
  const [session, canRead, canClose] = await Promise.all([
    getAdminSessionFromCookie(),
    adminCan("boutique", "finance"),
    adminCan("boutique", "cloture_caisse"),
  ]);

  if (!canRead) {
    return (
      <div className="space-y-5">
        <h1 className="text-xl font-bold text-slate-900">{canClose ? "Clôture de caisse" : "Finances"}</h1>
        {canClose
          ? <ClotureCaisse canClose />
          : <p className="text-sm text-slate-500">Vous n&apos;avez pas accès à cette page. Demandez le droit « Finance » à un administrateur.</p>}
      </div>
    );
  }

  try {
    const { items, total, stats } = await apiGet<{
      items: Parameters<typeof FinanceManagerType>[0]["initialItems"];
      total: number;
      stats: Parameters<typeof FinanceManagerType>[0]["initialStats"];
    }>("/api/admin/finance?limit=200");

    return (
      <FinanceManager
        initialItems={items}
        initialStats={stats}
        initialTotal={total}
        canCorrect={["super_admin", "admin"].includes(session?.role ?? "")}
        canClose={canClose}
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
