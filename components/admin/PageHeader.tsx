"use client";

import { Search, Plus } from "lucide-react";
import { AdminMenuButton } from "@/components/admin/AdminMenuContext";

// ─── Accent palette per module ────────────────────────────────────────────────

const ACCENT_MAP = {
  amber: {
    cta:     "bg-emerald-800 hover:bg-emerald-700",
    refresh: "hover:text-emerald-700",
  },
  brand: {
    cta:     "bg-emerald-800 hover:bg-emerald-700",
    refresh: "hover:text-emerald-700",
  },
  emerald: {
    cta:     "bg-emerald-800 hover:bg-emerald-700",
    refresh: "hover:text-emerald-700",
  },
  indigo: {
    cta:     "bg-emerald-800 hover:bg-emerald-700",
    refresh: "hover:text-emerald-700",
  },
} as const;

export type AccentColor = keyof typeof ACCENT_MAP;

// ─── Props ────────────────────────────────────────────────────────────────────

interface PageHeaderProps {
  /** Main page title */
  title: string;
  /** Subtitle / description */
  subtitle?: string;
  /** Module accent color — controls CTA bg, refresh hover */
  accent?: AccentColor;
  // Search
  searchValue?:    string;
  onSearchChange?: (v: string) => void;
  onSearch?:       (e: React.FormEvent) => void;
  searchPlaceholder?: string;

  // Refresh button
  onRefresh?: () => void;
  refreshLoading?: boolean;

  // Primary CTA button
  ctaLabel?:   string;
  ctaShortLabel?: string; // on phones, when the full label is too long
  ctaIcon?:    React.ElementType;
  onCtaClick?: () => void;

  /** Extra elements inserted between refresh and CTA (e.g. secondary buttons) */
  extra?: React.ReactNode;
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function PageHeader({
  title,
  subtitle,
  accent = "brand",
  searchValue,
  onSearchChange,
  onSearch,
  searchPlaceholder = "Rechercher…",
  onRefresh,
  refreshLoading = false,
  ctaLabel,
  ctaShortLabel,
  ctaIcon: CtaIcon = Plus,
  onCtaClick,
  extra,
}: PageHeaderProps) {
  const a = ACCENT_MAP[accent];

  return (
    // data-page-header hides the menu row of AdminShell, the button being here
    <div data-page-header className="flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
      {/* Left — mobile menu + title + subtitle */}
      <div className="flex items-center gap-3 min-w-0">
        <AdminMenuButton />
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-slate-900 leading-tight">{title}</h1>
          {subtitle && <p className="text-sm text-slate-500 leading-snug">{subtitle}</p>}
        </div>
      </div>

      {/* Right — search + actions */}
      {/* Same corners for the buttons given in `extra` */}
      <div className="flex items-center gap-2 flex-wrap [&_a]:rounded-[10px] [&_button]:rounded-[10px] [&_select]:rounded-[10px]">
        {/* Search */}
        {onSearch && onSearchChange !== undefined && (
          <form onSubmit={onSearch} className="relative flex-[1_1_150px] sm:flex-none">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 pointer-events-none" />
            <input
              type="text"
              className="h-10 pl-9 pr-4 text-sm text-slate-700 placeholder:text-slate-500 bg-slate-200/70 hover:bg-slate-200 rounded-[10px] focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 w-full sm:w-52 transition-colors"
              placeholder={searchPlaceholder}
              value={searchValue}
              onChange={e => onSearchChange(e.target.value)}
            />
          </form>
        )}

        {/* Extra slot (filters, selects, secondary buttons…) */}
        {extra}

        {/* Primary CTA */}
        {ctaLabel && onCtaClick && (
          <button
            type="button"
            onClick={onCtaClick}
            className={`h-10 flex items-center gap-2 px-4 rounded-[10px] ${a.cta} text-white text-sm font-bold transition-colors`}
          >
            <CtaIcon className="w-4 h-4" />
            {ctaShortLabel
              ? <><span className="sm:hidden">{ctaShortLabel}</span><span className="max-sm:hidden">{ctaLabel}</span></>
              : ctaLabel}
          </button>
        )}
      </div>
    </div>
  );
}
