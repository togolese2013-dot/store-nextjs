import type mysql from "mysql2/promise";
import { db } from "./db";
import { CreanceError } from "./creances";
import { montantCoupon, refusCoupon, type CouponRegle } from "./ventes-regles";

// Coupons, for the website and for the shop: one set of rules, one count of uses.

const SELECT_SQL = "SELECT code, type, valeur, min_order, max_uses, uses_count, expires_at, actif FROM coupons WHERE code = ? LIMIT 1";

export const normaliserCode = (code: unknown) => String(code ?? "").trim().toUpperCase().slice(0, 50);

/** The coupon when it can be used today, or the reason why not. */
export async function lireCoupon(
  code: string, executor: Pick<mysql.Connection, "execute"> = db, lock = false
): Promise<{ coupon: CouponRegle; erreur: "" } | { coupon: null; erreur: string }> {
  const [[c]] = await executor.execute<mysql.RowDataPacket[]>(`${SELECT_SQL}${lock ? " FOR UPDATE" : ""}`, [code]);
  const refuse = (erreur: string) => ({ coupon: null, erreur });
  if (!c || !c.actif) return refuse("Code invalide ou inactif.");
  if (c.expires_at && new Date(c.expires_at) < new Date()) return refuse("Ce code a expiré.");
  if (Number(c.max_uses) > 0 && Number(c.uses_count) >= Number(c.max_uses)) return refuse("Ce code a atteint sa limite d'utilisation.");
  return {
    coupon: { code: c.code, type: c.type === "fixed" ? "fixed" : "percent", valeur: Number(c.valeur), min_order: Number(c.min_order) }, erreur: "",
  };
}

/** Uses a coupon for a shop sale. The row stays locked, so the limit of uses is never exceeded. */
export async function utiliserCoupon(
  conn: mysql.PoolConnection, code: string, vente: { sousTotal: number; remise: number; articleReduit: boolean }
): Promise<{ code: string; montant: number }> {
  const { coupon, erreur } = await lireCoupon(code, conn, true);
  if (!coupon) throw new CreanceError(`Coupon ${code} : ${erreur}`, 409);
  const refus = refusCoupon(coupon, vente.sousTotal, vente.articleReduit);
  if (refus) throw new CreanceError(refus, 409);
  await conn.execute("UPDATE coupons SET uses_count = uses_count + 1 WHERE code = ?", [coupon.code]);
  return { code: coupon.code, montant: Math.min(montantCoupon(coupon, vente.sousTotal), vente.sousTotal - vente.remise) };
}

/** The sale is cancelled or deleted: its coupon can be used again. */
export async function rendreCoupon(conn: mysql.PoolConnection, code: string | null): Promise<void> {
  if (code) await conn.execute("UPDATE coupons SET uses_count = uses_count - 1 WHERE code = ? AND uses_count > 0", [code]);
}
