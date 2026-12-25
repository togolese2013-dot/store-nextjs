// Pure presentational component — no "use client" needed (no hooks)

export interface TabItem {
  key:    string;
  label:  string;
  /** On phones, when the full label is too long */
  shortLabel?: string;
  count?: number;
}

interface TabBarProps {
  tabs:     TabItem[];
  active:   string;
  onChange: (key: string) => void;
}

export default function TabBar({ tabs, active, onChange }: TabBarProps) {
  return (
    <div className="flex flex-wrap gap-2">
      {tabs.map(tab => (
        <button key={tab.key} type="button" aria-pressed={active === tab.key} onClick={() => onChange(tab.key)}
          className={`h-10 px-3 sm:px-4 inline-flex items-center gap-1.5 rounded-[10px] text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
            active === tab.key ? "bg-emerald-100 text-emerald-800" : "bg-slate-200/70 text-slate-700 hover:bg-slate-200"
          }`}>
          {tab.shortLabel ? <><span className="sm:hidden">{tab.shortLabel}</span><span className="max-sm:hidden">{tab.label}</span></> : tab.label}
          {tab.count !== undefined && <span className="tabular-nums">{tab.count}</span>}
        </button>
      ))}
    </div>
  );
}
