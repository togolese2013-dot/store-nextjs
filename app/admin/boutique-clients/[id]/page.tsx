import { getAdminSession } from "@/lib/auth";
import { redirect, notFound } from "next/navigation";
import { getFicheClient } from "@/lib/clients-suivi";
import { getHistoriquePoints, getSoldeClient } from "@/lib/fidelite";
import ClientDetailPage from "@/components/admin/ClientDetailPage";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function BoutiqueClientDetailPage({ params }: Props) {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");

  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id <= 0) notFound();
  const fiche = await getFicheClient(id);
  if (!fiche) notFound();
  const [points, mouvements] = await Promise.all([getSoldeClient(id), getHistoriquePoints(id)]);

  return <ClientDetailPage fiche={fiche} points={points} mouvements={mouvements} />;
}
