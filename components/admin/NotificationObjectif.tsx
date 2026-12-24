"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Target, X } from "lucide-react";
import type { MonObjectif } from "@/lib/objectifs";
import { formatPrice } from "@/lib/utils";

const DUREE = 8_000;
const SWIPE = 30; // pixels upwards that close it

/** What was last shown on this device: once a day, and again when the goal changes. */
const signature = (o: MonObjectif) => `${new Date().toISOString().slice(0, 10)}|${o.objectif}`;

function dejaVu(key: string, value: string): boolean {
  try { return localStorage.getItem(key) === value; } catch { return false; }
}
function retenir(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* private browsing */ }
}

/** Like a phone notification: slides in at the top of the shop pages, leaves by itself, blocks nothing. */
export default function NotificationObjectif({ compte, canOpen }: { compte: string; canOpen: boolean }) {
  const [objectif, setObjectif] = useState<MonObjectif | null>(null);
  const [held,     setHeld]     = useState(false); // being read: the time stops
  const startY = useRef<number | null>(null);
  const swiped = useRef(false);
  const close  = useCallback(() => { setObjectif(null); setHeld(false); }, []);

  useEffect(() => {
    const key = `objectif_notifie_${compte}`;
    let active = true;
    async function load() {
      const res  = await fetch("/api/admin/ventes/objectifs/moi").catch(() => null);
      const data = res?.ok ? await res.json().catch(() => null) : null;
      const o: MonObjectif | null = data?.objectif ?? null;
      if (!active || !o || dejaVu(key, signature(o))) return;
      retenir(key, signature(o));
      setObjectif(o);
    }
    load();
    // On a phone the admin often stays open in the background
    const onVisible = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { active = false; document.removeEventListener("visibilitychange", onVisible); };
  }, [compte]);

  useEffect(() => {
    if (!objectif || held) return;
    const timer = setTimeout(close, DUREE);
    return () => clearTimeout(timer);
  }, [objectif, held, close]);

  if (!objectif) return null;

  const pct   = Math.max(0, Math.floor((objectif.montant / objectif.objectif) * 100)); // 100 % only once reached
  const reste = Math.max(0, objectif.objectif - objectif.montant);
  const mois  = new Date(`${objectif.mois}-15`).toLocaleDateString("fr-FR", { month: "long" });

  const content = (
    <>
      <span className="flex items-center gap-2 pr-9">
        <Target className="w-4 h-4 shrink-0 text-emerald-800" aria-hidden="true" />
        <span className="flex-1 min-w-0 truncate font-semibold text-slate-900">{reste > 0 ? `Objectif ${mois}` : "Objectif atteint"}</span>
        <span className="font-bold text-emerald-800">{pct} %</span>
      </span>
      <span className="block mt-2.5 h-1.5 rounded-full bg-slate-200 overflow-hidden" aria-hidden="true">
        <span className="block h-full rounded-full bg-emerald-700" style={{ width: `${Math.min(100, pct)}%` }} />
      </span>
      <span className="mt-2 flex justify-between gap-3">
        <span><span className="block text-xs text-slate-600">Atteint</span><b className="font-semibold text-slate-900">{formatPrice(objectif.montant)}</b></span>
        <span className="text-right">
          <span className="block text-xs text-slate-600">{reste > 0 ? "Reste" : "Objectif"}</span>
          <b className="font-semibold text-slate-900">{formatPrice(reste > 0 ? reste : objectif.objectif)}</b>
        </span>
      </span>
    </>
  );
  const body = "block p-3.5 rounded-[16px] focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600";

  return (
    <div role="status"
      onPointerEnter={e => { if (e.pointerType === "mouse") setHeld(true); }} onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}
      onTouchStart={e => { startY.current = e.touches[0].clientY; swiped.current = false; }}
      onTouchMove={e => {
        if (startY.current === null || startY.current - e.touches[0].clientY < SWIPE) return;
        startY.current = null; swiped.current = true; close();
      }}
      className="animate-slide-down fixed z-[45] top-[max(0.75rem,env(safe-area-inset-top))] inset-x-3 sm:left-auto sm:right-4 sm:w-80 touch-none bg-white rounded-[16px] shadow-lg ring-1 ring-slate-200 text-sm tabular-nums">
      {canOpen
        ? <Link href="/admin/objectifs" draggable={false} onClick={e => { if (swiped.current) e.preventDefault(); else close(); }} className={body}>{content}</Link>
        : <div className={body}>{content}</div>}
      <button type="button" aria-label="Fermer" onClick={close}
        className="absolute top-0.5 right-0.5 w-10 h-10 inline-flex items-center justify-center rounded-[14px] text-slate-500 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
