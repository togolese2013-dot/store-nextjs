import type { Product } from "@/lib/utils";
import { AMBER, GREEN, GREY, RED } from "@/components/admin/VentesTable";

/** Address of a photo: the oldest ones are saved as a bare file name. */
export const photoUrl = (url: string | null | undefined) => !url ? null : url.startsWith("http") || url.startsWith("/") ? url : `/api/uploads/${url}`;

/** Store room stock: the sum of the variants when there are some, nothing for a supplier's product. */
export const stockOf = (p: Product) => p.entrepot_id ? null : Number(p.variants_stock ?? p.stock_magasin ?? 0);

export const niveau = (stock: number | null) =>
  stock === null ? { label: "Externe", color: GREY }
  : stock <= 0   ? { label: "Épuisé", color: RED }
  : stock <= 5   ? { label: "Stock faible", color: AMBER }
  :                { label: "En stock", color: GREEN };
