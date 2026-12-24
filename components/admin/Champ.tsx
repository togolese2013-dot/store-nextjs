"use client";

import { useId } from "react";
import { ChevronDown } from "lucide-react";
import { INPUT, LABEL } from "@/components/admin/ui";

/** Label above a field, with an optional detail beside it and a line of help below. */
export function Champ({ label, detail, help, className = "", children }: {
  label: React.ReactNode; detail?: React.ReactNode; help?: React.ReactNode; className?: string; children: React.ReactNode;
}) {
  return (
    <div className={`min-w-0 ${className}`}>
      <label className="block">
        <span className={`${LABEL} flex flex-wrap items-baseline justify-between gap-x-2`}>
          <span>{label}</span>
          {detail && <span className="text-xs font-normal text-slate-500">{detail}</span>}
        </span>
        {children}
      </label>
      {help && <p className="mt-1.5 text-xs text-slate-500 break-words">{help}</p>}
    </div>
  );
}

/** Native list of a form, same height as the other fields. */
export function Liste({ className = "", ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={`relative block ${className}`}>
      <select {...props} className={`${INPUT} appearance-none pr-9 font-normal`} />
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
    </span>
  );
}

export function Interrupteur({ checked, onChange, label, disabled }: {
  checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-3 min-h-10">
      <button type="button" role="switch" aria-checked={checked} aria-labelledby={id} disabled={disabled} onClick={() => onChange(!checked)}
        className={`relative w-10 h-6 shrink-0 rounded-full transition-colors disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-emerald-600 ${checked ? "bg-emerald-700" : "bg-slate-300"}`}>
        <span className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white shadow transition-transform ${checked ? "translate-x-4" : ""}`} />
      </button>
      <span id={id} onClick={() => { if (!disabled) onChange(!checked); }} className="text-sm font-medium text-slate-700 cursor-pointer select-none">{label}</span>
    </div>
  );
}

/** Group of fields of a long form. */
export function Partie({ title, detail, action, children }: { title: string; detail?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-4 pt-5 border-t border-slate-200 first:pt-0 first:border-t-0">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-bold text-slate-900">{title}</h3>
          {detail && <p className="text-xs text-slate-500">{detail}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
