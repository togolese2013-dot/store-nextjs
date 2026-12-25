import { redirect } from "next/navigation";
import { getAdminSession } from "@/lib/auth";
import RelancesClients from "@/components/admin/RelancesClients";

export const metadata = { title: "À relancer" };

export default async function RelancesClientsPage() {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");

  return <RelancesClients />;
}
