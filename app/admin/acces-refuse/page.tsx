import Link from "next/link";
import AccessDenied from "@/components/admin/AccessDenied";
import { describePage } from "@/lib/admin-access";

export const metadata = { title: "Accès refusé" };

/** Rendered by middleware.ts in place of a page the signed-in account may not open. */
export default async function DeniedPage({ searchParams }: { searchParams: Promise<{ page?: string | string[] }> }) {
  const { page } = await searchParams;
  const { title, permission } = describePage(typeof page === "string" ? page : "");
  return (
    <div className="max-w-2xl mx-auto px-4 py-8 space-y-5">
      <AccessDenied title={title} permission={permission} />
      <Link href="/admin" className="inline-block text-sm font-semibold text-emerald-700 hover:text-emerald-800">
        Retour à l&apos;accueil
      </Link>
    </div>
  );
}
