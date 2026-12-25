"use client";

import { INPUT, LABEL, SECONDARY } from "@/components/admin/ui";
import { formatPoints, POINTS_MINIMUM, VALEUR_POINT, valeurPoints } from "@/lib/clients-regles";
import { formatPrice } from "@/lib/utils";

/** Loyalty points used on a sale. `montant`: what is left to pay before them; `refus`: why they cannot be used, or "". */
export default function VentePoints({ value, solde, montant, refus, onChange }: {
  value: string; solde: number; montant: number; refus: string; onChange: (points: string) => void;
}) {
  const points  = Math.max(0, Math.floor(Number(value) || 0));
  const maximum = Math.min(solde, Math.floor(montant / VALEUR_POINT));

  if (solde < POINTS_MINIMUM && points === 0) {
    return <p className="text-[13px] text-slate-600">{formatPoints(solde)} : utilisables à partir de {POINTS_MINIMUM}.</p>;
  }
  return (
    <div>
      <label htmlFor="vente-points" className={LABEL}>Points du client</label>
      <div className="flex gap-2">
        <input id="vente-points" type="number" inputMode="numeric" min={0} max={maximum} step={1} placeholder="0" value={value}
          aria-invalid={!!refus} aria-describedby={refus ? "vente-points-refus" : undefined}
          onChange={e => onChange(e.target.value)} className={`${INPUT} !h-10 flex-1 min-w-0 tabular-nums`} />
        <button type="button" onClick={() => onChange(String(maximum))} disabled={maximum <= 0 || points === maximum} className={`${SECONDARY} !h-10 shrink-0`}>Tout utiliser</button>
      </div>
      {refus && <p id="vente-points-refus" role="alert" className="mt-1.5 text-[13px] font-semibold text-red-800">{refus}</p>}
      {points > 0 && !refus && (
        <div role="status" className="mt-2 px-3 py-2.5 flex items-center justify-between gap-3 rounded-[10px] bg-emerald-100 text-emerald-800">
          <p>
            <b className="block font-bold">{formatPoints(points)}</b>
            <span className="text-[13px]">Il en restera {(solde - points).toLocaleString("fr-FR")}</span>
          </p>
          <b className="shrink-0 font-bold tabular-nums whitespace-nowrap">− {formatPrice(valeurPoints(points))}</b>
        </div>
      )}
    </div>
  );
}
