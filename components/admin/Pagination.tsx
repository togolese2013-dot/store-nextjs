"use client";

import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";

interface Props {
  offset:   number;
  limit:    number;
  total:    number;
  /** What is counted, in the plural: "ventes" */
  label:    string;
  loading:  boolean;
  onChange: (offset: number) => void;
}

interface PageLink { page: number; wideOnly: boolean }

/** First, last and pages around the current one. Phones only have room for five. */
function pageLinks(current: number, count: number): PageLink[] {
  const pages = Array.from({ length: count }, (_, i) => i + 1);
  if (count <= 5) return pages.map(page => ({ page, wideOnly: false }));
  const always = (p: number) =>
    p === 1 || p === count || p === current || (current <= 3 && p <= 3) || (current >= count - 2 && p >= count - 2);
  return pages
    .filter(p => always(p) || Math.abs(p - current) === 1)
    .map(page => ({ page, wideOnly: !always(page) }));
}

const BUTTON = "flex-1 sm:flex-none max-w-11 sm:w-11 h-11 items-center justify-center rounded-[10px] text-sm font-semibold tabular-nums transition-colors " +
  "focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-emerald-600";
const IDLE   = "bg-white text-slate-700 shadow-sm hover:bg-slate-100 disabled:opacity-40 disabled:hover:bg-white";

export default function Pagination({ offset, limit, total, label, loading, onChange }: Props) {
  const count = Math.ceil(total / limit);
  if (count <= 1) return null;
  const current = Math.min(count, Math.floor(offset / limit) + 1);
  const goTo    = (page: number) => onChange((page - 1) * limit);
  const links   = pageLinks(current, count);

  return (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
      <p role="status" className="text-sm text-slate-600 tabular-nums">
        <strong className="font-semibold text-slate-900">{(current - 1) * limit + 1} – {Math.min(current * limit, total)}</strong> sur {total} {label}
      </p>
      <nav aria-label="Pagination" className="flex justify-center gap-1 sm:gap-1.5 w-full sm:w-auto">
        <button type="button" aria-label="Page précédente" disabled={current === 1} onClick={() => goTo(current - 1)} className={`inline-flex ${BUTTON} ${IDLE}`}>
          <ChevronLeft className="w-4 h-4" />
        </button>
        {links.map(({ page, wideOnly }, i) => (
          <span key={page} className="contents">
            {i > 0 && page - links[i - 1].page > 1 && (
              <span aria-hidden="true" className="flex-1 sm:flex-none max-w-11 sm:w-6 inline-flex items-center justify-center text-slate-600">…</span>
            )}
            <button type="button" aria-label={`Page ${page}`} aria-current={page === current ? "page" : undefined}
              onClick={() => { if (page !== current) goTo(page); }}
              className={`${wideOnly ? "hidden sm:inline-flex" : "inline-flex"} ${BUTTON} ${page === current ? "bg-emerald-800 text-white" : IDLE}`}>
              {page === current && loading ? <Loader2 className="w-4 h-4 animate-spin" /> : page}
            </button>
          </span>
        ))}
        <button type="button" aria-label="Page suivante" disabled={current === count} onClick={() => goTo(current + 1)} className={`inline-flex ${BUTTON} ${IDLE}`}>
          <ChevronRight className="w-4 h-4" />
        </button>
      </nav>
    </div>
  );
}
