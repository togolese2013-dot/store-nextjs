import { getAdminSession } from "@/lib/auth";
import { redirect, notFound } from "next/navigation";
import { getBoutiqueClientById, getBoutiqueClientFactures } from "@/lib/admin-db";
import ClientDetailPage from "@/components/admin/ClientDetailPage";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function BoutiqueClientDetailPage({ params }: Props) {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");

  const { id } = await params;
  const client = await getBoutiqueClientById(Number(id));
  if (!client) notFound();

  const factures = await getBoutiqueClientFactures(client);

  return <ClientDetailPage client={client} factures={factures} />;
}
