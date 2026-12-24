import { apiGet } from "@/lib/api";
import type { Category } from "@/lib/utils";
import { NewProduct } from "@/components/admin/ProductPages";

export const metadata = { title: "Nouveau produit" };

interface PageProps { searchParams: Promise<{ entrepot_id?: string }> }

export default async function NewProductPage({ searchParams }: PageProps) {
  const entrepotId = Number((await searchParams).entrepot_id) || undefined;
  const [categories, marques] = await Promise.all([
    apiGet<{ data: Category[] }>("/api/admin/categories").catch(() => ({ data: [] })),
    apiGet<{ data: { id: number; nom: string }[] }>("/api/admin/marques").catch(() => ({ data: [] })),
  ]);
  return <NewProduct categories={categories.data ?? []} marques={marques.data ?? []} entrepotId={entrepotId} />;
}
