"use client";

import { useState } from "react";
import { Loader2, X } from "lucide-react";
import { INPUT, LABEL, SECONDARY } from "@/components/admin/ui";
import { formatPrice } from "@/lib/utils";
import type { CouponRegle } from "@/lib/ventes-regles";

/** Coupon of a sale. `refus`: why the coupon chosen does not apply to the articles, or "". */
export default function VenteCoupon({ code, coupon, montant, refus, onCode, onCoupon }: {
  code: string; coupon: CouponRegle | null; montant: number; refus: string;
  onCode: (code: string) => void; onCoupon: (coupon: CouponRegle | null) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState("");

  async function apply() {
    if (loading || !code.trim()) return;
    setLoading(true); setError("");
    try {
      const res  = await fetch(`/api/admin/ventes/coupon?code=${encodeURIComponent(code.trim())}`);
      const data = await res.json().catch(() => ({}));
      if (res.ok) { onCode(data.coupon.code); onCoupon(data.coupon); }
      else { onCoupon(null); setError(data.error ?? "Erreur serveur."); }
    } catch {
      setError("Un coupon a besoin d'internet pour être vérifié.");
    }
    setLoading(false);
  }

  return (
    <div>
      <label htmlFor="vente-coupon" className={LABEL}>Code coupon</label>
      <div className="flex gap-2">
        <input id="vente-coupon" type="text" maxLength={50} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="Facultatif"
          value={code} disabled={loading} aria-invalid={!!error} aria-describedby={error ? "vente-coupon-erreur" : undefined}
          onChange={e => { onCode(e.target.value.toUpperCase()); setError(""); }}
          onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); apply(); } }}
          className={`${INPUT} !h-10 flex-1 min-w-0`} />
        <button type="button" onClick={apply} disabled={loading || !code.trim()} className={`${SECONDARY} !h-10 shrink-0`}>
          {loading && <Loader2 className="w-4 h-4 animate-spin" />} Appliquer
        </button>
      </div>
      {error && <p id="vente-coupon-erreur" role="alert" className="mt-1.5 text-[13px] font-semibold text-red-800">{error}</p>}
      {coupon && (
        <div role="status" className={`mt-2 pl-3 py-1 flex items-center gap-2 rounded-[10px] ${refus ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"}`}>
          <p className="flex-1 min-w-0 py-1.5">
            <b className="block font-bold break-words">{coupon.code}</b>
            <span className="text-[13px]">{refus || (coupon.type === "percent" ? `${coupon.valeur.toLocaleString("fr-FR")} % de remise` : `${formatPrice(coupon.valeur)} de remise`)}</span>
          </p>
          {!refus && <b className="shrink-0 font-bold tabular-nums whitespace-nowrap">− {formatPrice(montant)}</b>}
          <button type="button" aria-label={`Retirer le coupon ${coupon.code}`} title="Retirer" onClick={() => { onCoupon(null); onCode(""); }}
            className="w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-[10px] hover:bg-white/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"><X className="w-4 h-4" /></button>
        </div>
      )}
    </div>
  );
}
