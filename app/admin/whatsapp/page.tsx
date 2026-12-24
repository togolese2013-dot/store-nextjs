"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import PageHeader from "@/components/admin/PageHeader";
import Link from "next/link";
import { MessageCircle, User, RefreshCw, Image, Mic } from "lucide-react";
import { Chargement, Confirmation } from "@/components/admin/Fenetre";
import { AMBER, GREY, Tag } from "@/components/admin/VentesTable";
import { CARD, EMPTY, SECONDARY } from "@/components/admin/ui";

type Thread = {
  telephone:         string;
  contact_name:      string | null;
  dernier_message:   string;
  dernier_direction: "inbound" | "outbound";
  dernier_type:      string;
  last_at:           string;
  notre_numero:      string | null;
  total_messages:    number;
  unread:            number;
};

function NumeroBadge({ numero, allNumeros }: { numero: string | null; allNumeros: string[] }) {
  if (!numero) return null;
  const idx = allNumeros.indexOf(numero);
  const configs = [
    { label: "Commande de colis", color: AMBER },
    { label: "Boutique",          color: GREY  },
  ];
  const cfg = configs[idx] ?? { label: numero.slice(-4), color: GREY };
  return <Tag {...cfg} />;
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1)  return "À l'instant";
  if (mins < 60) return `il y a ${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `il y a ${hours}h`;
  return `il y a ${Math.floor(hours / 24)}j`;
}

function lastMessagePreview(type: string, body: string): { icon: React.ReactNode; text: string } {
  if (type === "image")    return { icon: <Image className="w-3 h-3 inline mr-1" />,  text: "Image" };
  if (type === "audio")    return { icon: <Mic   className="w-3 h-3 inline mr-1" />,  text: "Message vocal" };
  return { icon: null, text: body };
}

export default function WhatsappInboxPage() {
  const [threads,    setThreads]    = useState<Thread[]>([]);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Thread | null>(null);

  // Long-press state
  const pressTimer  = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressActive = useRef(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    try {
      const res  = await fetch("/api/admin/whatsapp/threads");
      const data = await res.json();
      setThreads(data.threads ?? []);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
    const interval = setInterval(() => load(true), 30_000);
    return () => clearInterval(interval);
  }, [load]);

  function startPress(t: Thread) {
    pressActive.current = false;
    pressTimer.current = setTimeout(() => {
      pressActive.current = true;
      navigator.vibrate?.(60);
      setDeleteTarget(t);
    }, 600);
  }

  function cancelPress() {
    if (pressTimer.current) clearTimeout(pressTimer.current);
  }

  async function confirmDelete(target: Thread): Promise<string | null> {
    const res = await fetch(`/api/admin/whatsapp/threads/${encodeURIComponent(target.telephone)}`, { method: "DELETE" });
    if (!res.ok) return "La conversation n'a pas été supprimée.";
    setThreads(prev => prev.filter(t => t.telephone !== target.telephone));
    setDeleteTarget(null);
    return null;
  }

  const totalUnread = threads.reduce((s, t) => s + t.unread, 0);

  // Numéros distincts triés par première apparition (oldest thread = Commande de colis)
  const allNumeros = Array.from(
    new Set([...threads].reverse().map(t => t.notre_numero).filter(Boolean) as string[])
  );

  return (
    <div className="space-y-5">
      <PageHeader title="WhatsApp" extra={
        <button type="button" onClick={() => load(true)} disabled={refreshing} className={`${SECONDARY} h-10`}>
          <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} /> Actualiser
        </button>
      } />

      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        <div className="p-3 sm:p-4 rounded-[12px] shadow-sm bg-emerald-800 text-white">
          <p className="text-xs font-medium text-emerald-100">Non lus</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{totalUnread}</p>
        </div>
        <div className={`${CARD} p-3 sm:p-4`}>
          <p className="text-xs font-medium text-slate-600">Conversations</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{threads.length}</p>
        </div>
      </div>

      {loading ? <Chargement /> : threads.length === 0 ? (
        <div className={EMPTY}><MessageCircle className="w-10 h-10 opacity-30" /><p className="font-semibold">Aucun message reçu pour l&apos;instant</p></div>
      ) : (
        <div className="space-y-2">
          <div className={`${CARD} overflow-hidden divide-y divide-slate-100`}>
            {threads.map((t) => {
              const preview = lastMessagePreview(t.dernier_type, t.dernier_message);
              return (
                <Link
                  key={t.telephone}
                  href={`/admin/whatsapp/${encodeURIComponent(t.telephone)}`}
                  onClick={(e) => {
                    if (pressActive.current) { e.preventDefault(); return; }
                    window.dispatchEvent(new CustomEvent("wa-conversation-opened", { detail: { phone: t.telephone } }));
                  }}
                  onMouseDown={() => startPress(t)}
                  onMouseUp={cancelPress}
                  onMouseLeave={cancelPress}
                  onTouchStart={() => startPress(t)}
                  onTouchEnd={cancelPress}
                  onTouchMove={cancelPress}
                  onContextMenu={(e) => e.preventDefault()}
                  className="flex items-start gap-3 px-3.5 sm:px-5 py-3.5 hover:bg-slate-50 active:bg-slate-100 transition-colors select-none"
                >
                  <span className="shrink-0 w-11 h-11 rounded-[22px] bg-emerald-100 text-emerald-800 flex items-center justify-center"><User className="w-5 h-5" /></span>
                  <span className="flex-1 min-w-0">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate font-semibold text-slate-900">{t.contact_name || t.telephone}</span>
                      <span className="shrink-0 text-xs text-slate-600">{timeAgo(t.last_at)}</span>
                    </span>
                    <span className="mt-0.5 flex items-center justify-between gap-3">
                      <span className={`min-w-0 truncate text-sm ${t.unread > 0 ? "font-semibold text-slate-900" : "text-slate-600"}`}>
                        {t.dernier_direction === "outbound" && "Vous : "}{preview.icon}{preview.text}
                      </span>
                      {t.unread > 0 && <span aria-label={`${t.unread} non lus`} className="shrink-0 min-w-5 h-5 px-1.5 rounded-[10px] bg-emerald-800 text-white text-xs font-bold inline-flex items-center justify-center">{t.unread}</span>}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                      <NumeroBadge numero={t.notre_numero} allNumeros={allNumeros} />
                      {t.contact_name && <span>{t.telephone}</span>}
                      <span>{t.total_messages} message{t.total_messages > 1 ? "s" : ""}</span>
                    </span>
                  </span>
                </Link>
              );
            })}
          </div>
          <p className="text-xs text-slate-600">Appui long sur une conversation pour la supprimer.</p>
        </div>
      )}

      {deleteTarget && (
        <Confirmation title="Supprimer la conversation ?" subtitle={deleteTarget.contact_name || deleteTarget.telephone}
          message={`${deleteTarget.total_messages} message(s) seront supprimés. Cette action est irréversible.`}
          actionLabel="Supprimer" danger onConfirm={() => confirmDelete(deleteTarget)} onClose={() => setDeleteTarget(null)} />
      )}
    </div>
  );
}
