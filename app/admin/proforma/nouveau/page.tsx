import NouveauProforma from "@/components/admin/NouveauProforma";

export const metadata = { title: "Nouveau proforma" };

// The right to make a proforma is checked by the middleware (see admin-access.ts) and by the API
export default function NouveauProformaPage() {
  return <NouveauProforma />;
}
