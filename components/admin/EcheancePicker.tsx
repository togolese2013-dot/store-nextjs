"use client";

import { INPUT, choice } from "@/components/admin/ui";

const RACCOURCIS = [7, 15, 30];

/** Today + n days as YYYY-MM-DD (Togo runs on UTC). */
export function dateInDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

export default function EcheancePicker({ value, onChange, label = "Date d'échéance" }: { value: string; onChange: (date: string) => void; label?: string }) {
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-2">
        {RACCOURCIS.map(days => {
          const date = dateInDays(days);
          return (
            <button key={days} type="button" aria-pressed={value === date} onClick={() => onChange(date)} className={`${choice(value === date)} px-2`}>
              {days} jours
            </button>
          );
        })}
      </div>
      <input type="date" aria-label={label} value={value} min={dateInDays(0)} onChange={e => onChange(e.target.value)} className={`${INPUT} font-semibold`} />
    </div>
  );
}
