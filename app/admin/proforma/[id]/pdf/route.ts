import { getDevis } from "@/lib/admin-db";
import { adminCan } from "@/lib/admin-session";
import { proformaPdf } from "@/lib/pdf/ProformaDocument";

export const runtime = "nodejs";

/** PDF of a proforma. The session itself is checked by the middleware, as for every /admin address. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await adminCan("boutique", "proforma"))) return new Response("Accès refusé.", { status: 403 });
  const id = Number((await params).id);
  const devis = Number.isInteger(id) && id > 0 ? await getDevis(id) : null;
  if (!devis) return new Response("Proforma introuvable.", { status: 404 });

  const name = `Proforma-${devis.reference.replace(/[^\w-]/g, "_")}.pdf`;
  return new Response(new Uint8Array(await proformaPdf(devis)), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}"`, "Cache-Control": "private, no-store" },
  });
}
