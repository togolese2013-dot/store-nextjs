import type { MouvementPoints } from "@/lib/fidelite";

const formatDay = (date: string) => date.slice(0, 10).split("-").reverse().join("/");

/** Points earned, used and corrected, latest first. */
export default function HistoriquePoints({ mouvements }: { mouvements: MouvementPoints[] }) {
  if (mouvements.length === 0) return <p className="py-6 text-center text-sm text-slate-600">Aucun point pour l&apos;instant.</p>;
  return (
    <ul className="text-sm divide-y divide-slate-100">
      {mouvements.map(m => (
        <li key={m.cle} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
          <span className="min-w-0">
            <b className="block font-semibold text-slate-900 break-words">{m.titre}</b>
            <span className="text-xs text-slate-600 break-words">{formatDay(m.date)}, {m.detail}</span>
          </span>
          <b className={`shrink-0 font-bold tabular-nums whitespace-nowrap ${m.points < 0 ? "text-red-700" : "text-emerald-700"}`}>
            {m.points < 0 ? "−" : "+"} {Math.abs(m.points).toLocaleString("fr-FR")}
          </b>
        </li>
      ))}
    </ul>
  );
}
