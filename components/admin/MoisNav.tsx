"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { SECONDARY } from "@/components/admin/ui";

const decaler = (mois: string, n: number) => {
  const [year, month] = mois.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + n, 1)).toISOString().slice(0, 7);
};

export const moisEnLettres = (mois: string) => new Date(`${mois}-15`).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });

/** Previous and next month ("2026-12"), up to `max`. */
export default function MoisNav({ mois, max, onChange }: { mois: string; max: string; onChange: (mois: string) => void }) {
  return (
    <div className="flex items-center gap-2">
      <button type="button" aria-label="Mois précédent" onClick={() => onChange(decaler(mois, -1))} className={`${SECONDARY} w-11 !px-0`}><ChevronLeft className="w-5 h-5" /></button>
      <p className="min-w-40 text-center font-semibold text-slate-900 first-letter:uppercase">{moisEnLettres(mois)}</p>
      <button type="button" aria-label="Mois suivant" disabled={mois >= max} onClick={() => onChange(decaler(mois, 1))} className={`${SECONDARY} w-11 !px-0`}><ChevronRight className="w-5 h-5" /></button>
    </div>
  );
}
