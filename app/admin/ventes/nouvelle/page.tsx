import { redirect } from "next/navigation";
import NouvelleVente from "@/components/admin/NouvelleVente";
import { apiGet } from "@/lib/api";
import { getAdminSession } from "@/lib/auth";
import type { Devis } from "@/lib/admin-db";
import { parseItems } from "@/lib/recu";
import { articleKey, FORM_VIDE, type Brouillon, type VenteArticle } from "@/lib/vente-brouillon";

export const metadata = { title: "Nouvelle vente" };

function fromDevis(devis: Devis): { reference: string; brouillon: Brouillon; avis: string[] } {
  const items = new Map<string, VenteArticle>();
  const avis: string[] = [];
  for (const i of parseItems(devis.items)) {
    if (!i.produit_id) { avis.push(`${i.nom || "Produit libre"} : pas dans le stock, à ajouter comme produit avant de le vendre.`); continue; }
    const article = { produit_id: i.produit_id, variant_id: i.variant_id, nom: i.nom, reference: i.reference, prix: Number(i.prix), catalogue: Number(i.prix), normal: Number(i.prix), stock: 0, qty: Number(i.qty) };
    const same    = items.get(articleKey(article));
    items.set(articleKey(article), same ? { ...article, qty: same.qty + article.qty } : article);
  }
  return {
    reference: devis.reference, avis,
    brouillon: {
      devis_id: devis.id, items: [...items.values()],
      form: {
        ...FORM_VIDE, clientNom: devis.client_nom, clientTel: devis.client_tel ?? "", nouveauClient: true,
        remise: Number(devis.remise) > 0 ? String(Number(devis.remise)) : "", note: devis.note ?? "",
      },
    },
  };
}

// The right to create a sale is checked by the middleware (see admin-access.ts) and by the API
export default async function NouvelleVentePage({ searchParams }: { searchParams: Promise<{ proforma?: string; hors_ligne?: string }> }) {
  const [session, { proforma, hors_ligne }] = await Promise.all([getAdminSession(), searchParams]);
  if (!session) redirect("/admin/login");

  const devis = proforma && /^\d+$/.test(proforma)
    ? await apiGet<Devis>(`/api/admin/ventes/devis/${proforma}`).catch(() => null) : null;
  // Already sold: show that sale instead of preparing a second one
  if (devis?.facture_id) redirect(`/admin/ventes/${devis.facture_id}`);

  return (
    <NouvelleVente
      key={`${devis?.id ?? ""}_${hors_ligne ?? ""}`}
      vendeur={`${session.role === "staff" ? "staff" : "admin"}_${session.id}`}
      admin={["super_admin", "admin"].includes(session.role)}
      proforma={devis && fromDevis(devis)}
      horsLigne={hors_ligne ?? null}
    />
  );
}
