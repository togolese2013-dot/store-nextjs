import { redirect } from "next/navigation";
import PresenceManager from "@/components/admin/PresenceManager";
import { getAdminSession } from "@/lib/auth";

export const metadata = { title: "Présence" };

// Who may open it: admin-access.ts. The API only gives a team member their own days.
export default async function PresencePage() {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");
  return <PresenceManager moi={{ id: Number(session.id), compte: session.role === "staff" ? "staff" : "admin" }} admin={["super_admin", "admin"].includes(session.role)} />;
}
