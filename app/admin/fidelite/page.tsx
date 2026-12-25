import { redirect } from "next/navigation";
import { getAdminSession } from "@/lib/auth";
import { listClientsPoints } from "@/lib/fidelite";
import FideliteManager from "@/components/admin/FideliteManager";

export const metadata = { title: "Fidélité" };

export default async function FidelitePage() {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");

  return <FideliteManager clients={await listClientsPoints()} canAdjust={session.role !== "staff"} />;
}
