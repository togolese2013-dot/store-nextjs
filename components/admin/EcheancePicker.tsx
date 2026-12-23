"use client";

const RACCOURCIS = [7, 15, 30];

/** Today + n days as YYYY-MM-DD (Togo runs on UTC). */
export function dateInDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

interface Props {
  value:    string;
  onChange: (date: string) => void;
}

export default function EcheancePicker({ value, onChange }: Props) {
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-2">
        {RACCOURCIS.map(days => {
          const date   = dateInDays(days);
          const active = value === date;
          return (
            <button
              key={days}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(date)}
              className={`min-h-11 rounded-xl border text-sm font-semibold transition-colors ${
                active ? "border-amber-400 bg-amber-50 text-amber-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              {days} jours
            </button>
          );
        })}
      </div>
      <input
        type="date"
        aria-label="Date d'échéance"
        value={value}
        min={dateInDays(0)}
        onChange={e => onChange(e.target.value)}
        style={{ fontSize: "16px" }}
        className="w-full px-3 py-2.5 bg-white rounded-xl border border-slate-200 focus:outline-none focus:border-amber-400 font-semibold text-slate-700"
      />
    </div>
  );
}
