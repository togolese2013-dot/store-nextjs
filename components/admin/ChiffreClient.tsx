import { CARD } from "@/components/admin/ui";

/** Figure at the top of the client pages. */
export default function ChiffreClient({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className={`${CARD} min-w-0 p-3.5 sm:p-4`}>
      <p className="text-xs text-slate-600">{label}</p>
      <p className="mt-0.5 text-[17px] sm:text-xl font-bold text-slate-900 tabular-nums whitespace-nowrap">{value}</p>
      <p className="mt-0.5 text-xs text-slate-600">{detail}</p>
    </div>
  );
}
