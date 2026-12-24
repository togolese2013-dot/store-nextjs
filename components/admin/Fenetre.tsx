"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, Check, Loader2, X } from "lucide-react";
import { CARD, DANGER, PRIMARY, SECONDARY } from "@/components/admin/ui";

export function Erreur({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-center gap-2 px-4 py-3 bg-red-100 rounded-[10px] text-red-800 text-sm">
      <AlertTriangle className="w-4 h-4 shrink-0" />
      <span className="flex-1 min-w-0 break-words">{message}</span>
      {onRetry && <button type="button" onClick={onRetry} className="font-semibold underline underline-offset-2">Réessayer</button>}
    </div>
  );
}

/** Short message after an action; `error` keeps failures from looking like successes. */
export function Flash({ message, error }: { message: string; error?: boolean }) {
  if (!message) return null;
  return (
    <div role="status" className={`fixed top-4 right-4 left-4 sm:left-auto z-[60] px-5 py-3 rounded-[12px] shadow-lg text-white text-sm font-semibold ${error ? "bg-red-700" : "bg-emerald-800"}`}>
      {message}
    </div>
  );
}

export function Chargement() {
  return (
    <div className={`${CARD} py-20 flex flex-col items-center gap-3 text-slate-500`}>
      <Loader2 className="w-8 h-8 animate-spin" /><p className="text-sm font-semibold">Chargement…</p>
    </div>
  );
}

interface FenetreProps {
  title:     string;
  subtitle?: string;
  /** While saving, the window cannot be closed by mistake */
  busy?:     boolean;
  wide?:     boolean;
  /** Long form: only the cross or its button closes it, so that nothing typed is lost by mistake */
  stay?:     boolean;
  onClose:   () => void;
  children:  React.ReactNode;
}

/** Window of the admin: title, content, closed by Escape, the cross or a click outside. */
export default function Fenetre({ title, subtitle, busy = false, wide = false, stay = false, onClose, children }: FenetreProps) {
  const id    = useId();
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(() => {});
  close.current = () => { if (!busy) onClose(); };
  const locked = useRef(stay);
  locked.current = stay;

  useEffect(() => {
    const opener = document.activeElement;
    if (!panel.current?.contains(opener)) panel.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !locked.current) close.current(); };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-900/50" onClick={() => { if (!stay) close.current(); }} />
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={id}
        className={`relative bg-white rounded-[12px] shadow-xl w-full ${wide ? "max-w-3xl" : "max-w-md"} max-h-[calc(100dvh-2rem)] overflow-y-auto focus:outline-none`}>
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-4 border-b border-slate-200">
          <div className="min-w-0">
            <h2 id={id} className="font-bold text-slate-900 text-lg">{title}</h2>
            {subtitle && <p className="mt-0.5 text-sm text-slate-600 break-words">{subtitle}</p>}
          </div>
          <button type="button" aria-label="Fermer" onClick={() => close.current()} disabled={busy}
            className="w-10 h-10 -mt-1.5 -mr-2 shrink-0 inline-flex items-center justify-center rounded-[10px] hover:bg-slate-100 text-slate-600 transition-colors"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

/** Buttons at the bottom of a window: the action first, then the way out. */
export function Boutons({ label, saving, disabled, danger, closeLabel = "Fermer", onClick, onClose }: {
  label:       string;
  saving:      boolean;
  disabled?:   boolean;
  danger?:     boolean;
  closeLabel?: string;
  /** Left out: the button submits its form */
  onClick?:    () => void;
  onClose:     () => void;
}) {
  return (
    <div className="flex gap-2 pt-1">
      <button type={onClick ? "button" : "submit"} onClick={onClick} disabled={saving || disabled} className={`flex-1 ${danger ? DANGER : PRIMARY}`}>
        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : !danger && <Check className="w-4 h-4" />} {label}
      </button>
      <button type="button" onClick={onClose} disabled={saving} className={SECONDARY}>{closeLabel}</button>
    </div>
  );
}

export interface ConfirmationProps {
  title:       string;
  subtitle?:   string;
  message?:    string;
  actionLabel: string;
  danger?:     boolean;
  /** Returns the error to show, or null once done: the caller then closes the window */
  onConfirm:   () => Promise<string | null>;
  onClose:     () => void;
}

/** Replaces the browser's own confirm() box. */
export function Confirmation({ title, subtitle, message, actionLabel, danger, onConfirm, onClose }: ConfirmationProps) {
  const [saving, setSaving] = useState(false);
  const [error,  setError]  = useState("");

  async function confirm() {
    if (saving) return;
    setSaving(true); setError("");
    const failure = await onConfirm().catch(() => "Erreur réseau, réessayez.");
    if (failure) { setError(failure); setSaving(false); }
  }

  return (
    <Fenetre title={title} subtitle={subtitle} busy={saving} onClose={onClose}>
      <div className="space-y-4">
        {message && <p className="text-sm text-slate-600">{message}</p>}
        {error && <Erreur message={error} />}
        <Boutons label={actionLabel} danger={danger} saving={saving} onClick={confirm} closeLabel="Annuler" onClose={onClose} />
      </div>
    </Fenetre>
  );
}
