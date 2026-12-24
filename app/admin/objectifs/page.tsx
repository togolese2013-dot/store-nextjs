import { redirect } from "next/navigation";
import ObjectifsManager from "@/components/admin/ObjectifsManager";
import { getAdminSession } from "@/lib/auth";

export const metadata = { title: "Objectifs" };

// Who may open it: admin-access.ts. The API only gives sellers their own line.
export default async function ObjectifsPage() {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");
  // Togo is on UTC, like the server
  return <ObjectifsManager moisActuel={new Date().toISOString().slice(0, 7)} admin={["super_admin", "admin"].includes(session.role)} />;
}
