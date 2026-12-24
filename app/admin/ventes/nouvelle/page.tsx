import NouvelleVente from "@/components/admin/NouvelleVente";

export const metadata = { title: "Nouvelle vente" };

// The right to create a sale is checked by the middleware (see admin-access.ts) and by the API
export default function NouvelleVentePage() {
  return <NouvelleVente />;
}
