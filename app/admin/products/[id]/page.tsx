import { notFound } from "next/navigation";
import { apiGet } from "@/lib/api";
import { EditProduct } from "@/components/admin/ProductPages";

export const dynamic = "force-dynamic";
export const metadata = { title: "Modifier un produit" };

interface PageProps { params: Promise<{ id: string }> }

export default async function EditProductPage({ params }: PageProps) {
  const { id } = await params;
  const res = await apiGet<{ product: { id: number; reference: string | null } }>(`/api/admin/products/${encodeURIComponent(id)}`).catch(() => null);
  if (!res?.product) notFound();
  return <EditProduct id={Number(res.product.id)} reference={res.product.reference ?? ""} />;
}
