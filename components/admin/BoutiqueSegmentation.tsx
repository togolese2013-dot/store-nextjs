"use client";

import { useState, useEffect } from "react";
import { Users } from "lucide-react";
import PageHeader from "@/components/admin/PageHeader";
import { Chargement } from "@/components/admin/Fenetre";
import { CARD, EMPTY } from "@/components/admin/ui";
import { formatPrice } from "@/lib/utils";
import type { BoutiqueClientStats } from "@/lib/admin-db";

// ─── Donut Chart SVG ──────────────────────────────────────────────────────────

const SEGMENT_COLORS: Record<string, string> = {
  particulier:   "#065f46",
  professionnel: "#6ee7b7",
};

function DonutChart({ segments, total }: { segments: { type_client: string; count: number }[]; total: number }) {
  const SIZE = 180;
  const R    = 70;
  const cx   = SIZE / 2;
  const cy   = SIZE / 2;
  const circumference = 2 * Math.PI * R;

  let offset = 0;
  const slices = segments.map(s => {
    const pct   = total > 0 ? s.count / total : 0;
    const dash  = pct * circumference;
    const gap   = circumference - dash;
    const slice = { ...s, dash, gap, offset, pct };
    offset += dash;
    return slice;
  });

  if (total === 0) {
    return (
      <div className="flex items-center justify-center" style={{ width: SIZE, height: SIZE }}>
        <div className="text-center text-slate-600">
          <Users className="w-10 h-10 mx-auto mb-1" />
          <p className="text-xs">Aucune donnée</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex items-center justify-center" style={{ width: SIZE, height: SIZE }}>
      <svg width={SIZE} height={SIZE}>
        <circle cx={cx} cy={cy} r={R} fill="none" stroke="#f1f5f9" strokeWidth={28} />
        {slices.map((s, i) => (
          <circle
            key={i}
            cx={cx} cy={cy} r={R}
            fill="none"
            stroke={SEGMENT_COLORS[s.type_client] ?? "#94a3b8"}
            strokeWidth={28}
            strokeDasharray={`${s.dash} ${s.gap}`}
            strokeDashoffset={-(s.offset - circumference / 4)}
            style={{ transition: "stroke-dasharray 0.5s ease" }}
          />
        ))}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <p className="text-xs text-slate-600 font-medium">Total</p>
        <p className="text-2xl font-bold text-slate-900">{total}</p>
        <p className="text-xs text-slate-600">clients</p>
      </div>
    </div>
  );
}

// ─── Line Chart SVG ───────────────────────────────────────────────────────────

function LineChart({ data }: { data: { mois: string; count: number }[] }) {
  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center h-40 text-slate-600">
        <p className="text-xs">Aucune donnée</p>
      </div>
    );
  }

  const W = 380;
  const H = 140;
  const PADDING = { top: 12, right: 16, bottom: 28, left: 28 };
  const maxVal = Math.max(...data.map(d => d.count), 1);
  const plotW  = W - PADDING.left - PADDING.right;
  const plotH  = H - PADDING.top - PADDING.bottom;

  const pts = data.map((d, i) => ({
    x: PADDING.left + (i / Math.max(data.length - 1, 1)) * plotW,
    y: PADDING.top + (1 - d.count / maxVal) * plotH,
    count: d.count,
    mois:  d.mois,
  }));

  const pathD = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
  const areaD = `${pathD} L ${pts[pts.length - 1].x} ${PADDING.top + plotH} L ${pts[0].x} ${PADDING.top + plotH} Z`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" className="overflow-visible">
      {/* Grid lines */}
      {[0, 0.5, 1].map((f, i) => (
        <line key={i}
          x1={PADDING.left} y1={PADDING.top + f * plotH}
          x2={W - PADDING.right} y2={PADDING.top + f * plotH}
          stroke="#f1f5f9" strokeWidth={1}
        />
      ))}
      {/* Area */}
      <path d={areaD} fill="#065f46" fillOpacity={0.08} />
      {/* Line */}
      <path d={pathD} fill="none" stroke="#065f46" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
      {/* Points */}
      {pts.map((p, i) => (
        <g key={i}>
          <circle cx={p.x} cy={p.y} r={4} fill="#fff" stroke="#065f46" strokeWidth={2} />
          <text x={p.x} y={p.y - 8} textAnchor="middle" fontSize={11} fill="#0f172a" fontWeight={600}>{p.count}</text>
        </g>
      ))}
      {/* X labels */}
      {pts.map((p, i) => (
        <text key={i} x={p.x} y={H - 4} textAnchor="middle" fontSize={11} fill="#475569">{p.mois}</text>
      ))}
      {/* Y labels */}
      {[0, Math.round(maxVal / 2), maxVal].map((v, i) => (
        <text key={i}
          x={PADDING.left - 4}
          y={PADDING.top + (1 - v / maxVal) * plotH + 3}
          textAnchor="end" fontSize={10} fill="#475569">
          {v}
        </text>
      ))}
    </svg>
  );
}

// ─── Blocks ───────────────────────────────────────────────────────────────────

function KpiCard({ label, sublabel, value, main }: { label: string; sublabel: string; value: React.ReactNode; main?: boolean }) {
  return (
    <div className={`min-w-0 p-3 sm:p-4 rounded-[12px] shadow-sm ${main ? "bg-emerald-800 text-white" : "bg-white"}`}>
      <p className={`text-xs font-medium ${main ? "text-emerald-100" : "text-slate-600"}`}>{label}</p>
      <p className="mt-1 text-lg sm:text-2xl font-bold tabular-nums whitespace-nowrap">{value}</p>
      <p className={`mt-1 text-xs ${main ? "text-emerald-100" : "text-slate-600"}`}>{sublabel}</p>
    </div>
  );
}

function Bloc({ title, empty, children }: { title: string; empty?: string; children: React.ReactNode }) {
  return (
    <section className={`${CARD} min-w-0 p-4 sm:p-5`}>
      <h2 className="mb-3 font-bold text-slate-900">{title}</h2>
      {empty ? <p className="py-6 text-center text-sm text-slate-600">{empty}</p> : children}
    </section>
  );
}

function ClientRow({ nom, detail, type_client, amount, amountClass }: {
  nom: string; detail: string | null; type_client: string; amount: string; amountClass: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-2.5 border-b border-slate-100 last:border-0 last:pb-0">
      <div className="min-w-0">
        <p className="font-semibold text-slate-900 text-sm leading-snug break-words">{nom}</p>
        <p className="text-[13px] text-slate-600"><span className="capitalize">{type_client}</span>{detail && ` · ${detail}`}</p>
      </div>
      <span className={`shrink-0 text-sm font-bold tabular-nums ${amountClass}`}>{amount}</span>
    </div>
  );
}

// ─── Main Component ────────────────────────────────────────────────────────────

export default function BoutiqueSegmentation() {
  const [stats,   setStats]   = useState<BoutiqueClientStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [migNeeded, setMigNeeded] = useState(false);

  async function load() {
    setLoading(true);
    const res  = await fetch("/api/admin/boutique-clients?stats=1");
    const data = await res.json();
    if (data._migrationNeeded) { setMigNeeded(true); setLoading(false); return; }
    if (data.success && data.data) setStats(data.data);
    setLoading(false);
  }

  useEffect(() => { load(); }, []);

  if (loading) return <div className="space-y-5"><PageHeader title="Segmentation" /><Chargement /></div>;

  if (migNeeded) {
    return (
      <div className="space-y-5">
        <PageHeader title="Segmentation" />
        <div className={EMPTY}>
          <Users className="w-10 h-10 opacity-30" />
          <p className="font-semibold">Migration requise</p>
          <p className="text-sm">Exécutez <code className="text-xs">scripts/boutique-clients-migration.sql</code> pour activer le module.</p>
        </div>
      </div>
    );
  }

  const s = stats ?? {
    total: 0, en_avance: 0, debiteurs: 0, total_avance: 0, total_du: 0, solde_moyen: 0,
    segments: [], acquisitions: [], top_debiteurs: [],
    top_depensiers: [], derniers: [],
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Segmentation" />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
        <KpiCard main label="Clients" sublabel={`${s.segments.length} segment${s.segments.length > 1 ? "s" : ""}`} value={s.total} />
        <KpiCard label="Clients en avance" sublabel={`${formatPrice(s.total_avance)} d'avance`} value={s.en_avance} />
        <KpiCard label="Clients débiteurs" sublabel={`${formatPrice(s.total_du)} dus`} value={s.debiteurs} />
        <KpiCard label="Solde moyen" sublabel={`${s.total - s.en_avance - s.debiteurs} neutres`} value={formatPrice(s.solde_moyen)} />
      </div>

      <div className="grid lg:grid-cols-2 gap-3">
        <Bloc title="Répartition par segment">
          <div className="flex items-center gap-6 flex-wrap">
            <DonutChart segments={s.segments} total={s.total} />
            <ul className="space-y-2">
              {s.segments.map(seg => (
                <li key={seg.type_client} className="flex items-center gap-2 text-sm">
                  <span className="w-3 h-3 rounded-[4px] shrink-0" style={{ backgroundColor: SEGMENT_COLORS[seg.type_client] ?? "#94a3b8" }} />
                  <span className="text-slate-700 capitalize">{seg.type_client}</span>
                  <span className="font-bold text-slate-900 tabular-nums">{seg.count}</span>
                </li>
              ))}
            </ul>
          </div>
        </Bloc>
        <Bloc title="Nouveaux clients par mois"><LineChart data={s.acquisitions} /></Bloc>
      </div>

      <div className="grid lg:grid-cols-3 gap-3 items-start">
        <Bloc title="Top débiteurs" empty={s.top_debiteurs.length === 0 ? "Aucun débiteur" : undefined}>
          {s.top_debiteurs.map(c => (
            <ClientRow key={c.id} nom={c.nom} detail={c.telephone} type_client={c.type_client} amount={formatPrice(Math.abs(c.solde))} amountClass="text-red-700" />
          ))}
        </Bloc>
        <Bloc title="Top dépensiers" empty={s.top_depensiers.length === 0 ? "Aucune donnée" : undefined}>
          {s.top_depensiers.map(c => (
            <ClientRow key={c.id} nom={String(c.nom)} detail={c.telephone} type_client={c.type_client} amount={formatPrice(Math.abs(c.total_achats))} amountClass="text-emerald-700" />
          ))}
        </Bloc>
        <Bloc title="Derniers clients ajoutés" empty={s.derniers.length === 0 ? "Aucun client" : undefined}>
          {s.derniers.map(c => (
            <ClientRow key={c.id} nom={c.nom} type_client={c.type_client} amount={formatPrice(c.solde)}
              detail={new Date(c.created_at).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" })}
              amountClass={c.solde === 0 ? "text-slate-600" : c.solde > 0 ? "text-emerald-700" : "text-red-700"} />
          ))}
        </Bloc>
      </div>
    </div>
  );
}
