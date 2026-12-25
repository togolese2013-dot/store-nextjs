"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ShoppingCart,  ChevronLeft, Send, RefreshCw, Trash2, X,
  Image as ImageIcon, Mic, Square,
} from "lucide-react";
import { Confirmation, Erreur } from "@/components/admin/Fenetre";
import { usePeutCommander } from "@/components/admin/CommandesWhatsapp";
import { AREA, INPUT, SECONDARY } from "@/components/admin/ui";

const ICON = "shrink-0 w-11 h-11 inline-flex items-center justify-center rounded-[10px] transition-colors disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600";
const GREY_ICON  = `${ICON} bg-slate-200/70 text-slate-700 hover:bg-slate-200`;
const GREEN_ICON = `${ICON} bg-emerald-800 text-white hover:bg-emerald-900`;

type Message = {
  id:           number;
  direction:    "inbound" | "outbound";
  body:         string;
  sent_by:      string | null;
  contact_name: string | null;
  lu:           number;
  media_id:     string | null;
  media_type:   string;
  mime_type:    string | null;
  created_at:   string;
};

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString("fr-FR", {
    day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit",
  });
}

/* ── Bulle image ────────────────────────────────────────────────────────── */
function ImageBubble({ mediaId, caption, outbound }: { mediaId: string; caption: string; outbound: boolean }) {
  const [open, setOpen] = useState(false);
  const src = `/api/admin/whatsapp/media/${mediaId}`;
  return (
    <>
      <div className="space-y-1 cursor-pointer" onClick={() => setOpen(true)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={caption || "Image"} className="rounded-[10px] max-w-[220px] max-h-[220px] object-cover" />
        {caption && <p className={`text-xs ${outbound ? "text-emerald-100" : "text-slate-600"}`}>{caption}</p>}
      </div>
      {open && (
        <div className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4" onClick={() => setOpen(false)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={caption || "Image"} className="max-w-full max-h-full rounded-[12px] object-contain" onClick={e => e.stopPropagation()} />
          <button type="button" aria-label="Fermer" className="absolute top-4 right-4 w-11 h-11 inline-flex items-center justify-center rounded-[10px] bg-white/20 text-white" onClick={() => setOpen(false)}>
            <X className="w-5 h-5" />
          </button>
        </div>
      )}
    </>
  );
}

/* ── Bulle audio ────────────────────────────────────────────────────────── */
function AudioBubble({ mediaId, outbound }: { mediaId: string; outbound: boolean }) {
  return (
    <audio
      controls
      src={`/api/admin/whatsapp/media/${mediaId}`}
      className={`h-10 max-w-[220px] ${outbound ? "[color-scheme:dark]" : ""}`}
    />
  );
}

/* ── Bouton micro avec enregistrement ───────────────────────────────────── */
function VoiceButton({ onSend, onError, sending }: { onSend: (blob: Blob, mime: string) => void; onError: (message: string) => void; sending: boolean }) {
  const [recording, setRecording]   = useState(false);
  const [seconds,   setSeconds]     = useState(0);
  const recRef     = useRef<MediaRecorder | null>(null);
  const chunksRef  = useRef<Blob[]>([]);
  const timerRef   = useRef<ReturnType<typeof setInterval> | null>(null);

  async function start() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime   = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "audio/ogg";
      const rec    = new MediaRecorder(stream, { mimeType: mime });
      chunksRef.current = [];
      rec.ondataavailable = e => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      rec.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(chunksRef.current, { type: mime });
        if (blob.size > 500) onSend(blob, mime);
      };
      rec.start(100);
      recRef.current = rec;
      setRecording(true);
      setSeconds(0);
      timerRef.current = setInterval(() => setSeconds(s => s + 1), 1000);
    } catch {
      onError("Impossible d'accéder au microphone.");
    }
  }

  function stop() {
    recRef.current?.stop();
    recRef.current = null;
    setRecording(false);
    if (timerRef.current) clearInterval(timerRef.current);
  }

  if (recording) {
    return (
      <button
        onClick={stop}
        type="button"
        aria-label="Arrêter et envoyer"
        className="shrink-0 inline-flex items-center gap-1.5 px-3 h-11 rounded-[10px] bg-red-700 text-white font-bold text-sm tabular-nums animate-pulse"
      >
        <Square className="w-3.5 h-3.5 fill-white" />
        {String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}
      </button>
    );
  }

  return (
    <button
      onPointerDown={start}
      disabled={sending}
      title="Maintenir pour enregistrer"
      type="button"
      aria-label="Enregistrer un message vocal"
      className={GREY_ICON}
    >
      <Mic className="w-5 h-5" />
    </button>
  );
}

/* ── Page principale ────────────────────────────────────────────────────── */
export default function WhatsappChatPage() {
  const params  = useParams();
  const router  = useRouter();
  const peutCommander = usePeutCommander();
  const phone   = decodeURIComponent(String(params.telefono));

  const [messages,  setMessages]  = useState<Message[]>([]);
  const [loading,   setLoading]   = useState(true);
  const [sending,   setSending]   = useState(false);
  const [body,      setBody]      = useState("");
  const [error,     setError]     = useState<string | null>(null);
  const [showDelete, setShowDelete] = useState(false);
  const [imagePreview, setImagePreview] = useState<{ file: File; url: string } | null>(null);

  const bottomRef  = useRef<HTMLDivElement>(null);
  const inputRef   = useRef<HTMLTextAreaElement>(null);
  const fileRef    = useRef<HTMLInputElement>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res  = await fetch(`/api/admin/whatsapp/threads/${encodeURIComponent(phone)}`);
      const data = await res.json();
      setMessages(data.messages ?? []);
    } finally {
      setLoading(false);
    }
  }, [phone]);

  useEffect(() => {
    load();
    const iv = setInterval(() => load(true), 20_000);
    return () => clearInterval(iv);
  }, [load]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  /* ── Envoi texte ──────────────────────────────────────────────────────── */
  async function handleSendText() {
    if (!body.trim() || sending) return;
    setError(null);
    setSending(true);
    try {
      const res = await fetch(`/api/admin/whatsapp/threads/${encodeURIComponent(phone)}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: body.trim() }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Erreur");
      setBody("");
      await load(true);
      inputRef.current?.focus();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur");
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSendText(); }
  }

  /* ── Envoi image ──────────────────────────────────────────────────────── */
  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImagePreview({ file, url: URL.createObjectURL(file) });
    e.target.value = "";
  }

  async function handleSendImage() {
    if (!imagePreview || sending) return;
    setError(null);
    setSending(true);
    try {
      const res = await fetch(`/api/admin/whatsapp/threads/${encodeURIComponent(phone)}/send-image`, {
        method:  "POST",
        headers: { "Content-Type": imagePreview.file.type, "x-caption": body.trim() },
        body:    imagePreview.file,
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Erreur");
      URL.revokeObjectURL(imagePreview.url);
      setImagePreview(null);
      setBody("");
      await load(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur");
    } finally {
      setSending(false);
    }
  }

  /* ── Envoi audio ──────────────────────────────────────────────────────── */
  async function handleSendAudio(blob: Blob, mime: string) {
    setError(null);
    setSending(true);
    try {
      const res = await fetch(`/api/admin/whatsapp/threads/${encodeURIComponent(phone)}/send-audio`, {
        method:  "POST",
        headers: { "Content-Type": mime },
        body:    blob,
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Erreur");
      await load(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur envoi vocal");
    } finally {
      setSending(false);
    }
  }

  /* ── Suppression conversation ─────────────────────────────────────────── */
  async function handleDelete(): Promise<string | null> {
    const res = await fetch(`/api/admin/whatsapp/threads/${encodeURIComponent(phone)}`, { method: "DELETE" });
    if (!res.ok) return "La conversation n'a pas été supprimée.";
    router.push("/admin/whatsapp");
    return null;
  }

  const contactName = messages.find(m => m.contact_name)?.contact_name ?? null;
  const displayName = contactName ?? phone;

  return (
    <div className="flex flex-col h-[calc(100dvh-6rem)] max-w-2xl">

      {/* data-page-header hides the menu row of AdminShell */}
      <div data-page-header className="flex items-center gap-2 pb-3 border-b border-slate-200 shrink-0">
        <Link href="/admin/whatsapp" aria-label="Retour aux conversations" className={GREY_ICON}><ChevronLeft className="w-5 h-5" /></Link>
        <div className="flex-1 min-w-0 px-1">
          <h1 className="text-lg font-bold text-slate-900 leading-tight truncate">{displayName}</h1>
          {contactName && <p className="text-sm text-slate-600">{phone}</p>}
        </div>
        {peutCommander && (
          <Link href={`/admin/orders/new?${new URLSearchParams({ origine: "whatsapp", telephone: phone, nom: contactName ?? "" })}`} title="Créer une commande" className={`${SECONDARY} shrink-0`}>
            <ShoppingCart className="w-4 h-4" /> Commande
          </Link>
        )}
        <button type="button" aria-label="Actualiser" title="Actualiser" onClick={() => load(true)} className={GREY_ICON}><RefreshCw className="w-4 h-4" /></button>
        <button type="button" aria-label="Supprimer la conversation" title="Supprimer" onClick={() => setShowDelete(true)} className={`${ICON} text-red-700 hover:bg-red-50`}><Trash2 className="w-4 h-4" /></button>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto py-4 space-y-3">
        {loading ? (
          <div className="flex justify-center items-center h-full text-slate-600">
            <RefreshCw className="w-6 h-6 animate-spin" />
          </div>
        ) : messages.length === 0 ? (
          <div className="flex justify-center items-center h-full text-slate-600 text-sm">Aucun message</div>
        ) : messages.map((msg) => {
          const out = msg.direction === "outbound";
          return (
            <div key={msg.id} className={`flex ${out ? "justify-end" : "justify-start"}`}>
              <div className={[
                "max-w-[78%] px-3.5 py-2.5 rounded-[12px] shadow-sm break-words",
                out
                  ? "bg-emerald-800 text-white rounded-tr-[4px]"
                  : "bg-white text-slate-900 rounded-tl-[4px]",
              ].join(" ")}>
                {msg.media_type === "image" && msg.media_id
                  ? <ImageBubble mediaId={msg.media_id} caption={msg.body !== "[Image]" ? msg.body : ""} outbound={out} />
                  : msg.media_type === "audio" && msg.media_id
                  ? <AudioBubble mediaId={msg.media_id} outbound={out} />
                  : <p className="text-sm leading-relaxed whitespace-pre-wrap">{msg.body}</p>
                }
                <p className={`text-xs mt-1 ${out ? "text-emerald-100" : "text-slate-600"}`}>
                  {out ? `Vous${msg.sent_by ? ` · ${msg.sent_by}` : ""}` : (contactName ?? phone)} · {formatTime(msg.created_at)}
                </p>
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      {/* Aperçu image avant envoi */}
      {imagePreview && (
        <div className="shrink-0 mb-2 flex items-end gap-2 p-3 bg-white rounded-[12px] shadow-sm">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={imagePreview.url} alt="" className="w-16 h-16 rounded-[10px] object-cover shrink-0" />
          <div className="flex-1 min-w-0">
            <input
              type="text"
              value={body}
              onChange={e => setBody(e.target.value)}
              placeholder="Légende (facultatif)"
              className={INPUT}
            />
          </div>
          <button onClick={() => { URL.revokeObjectURL(imagePreview.url); setImagePreview(null); }} aria-label="Retirer l'image" className={GREY_ICON}>
            <X className="w-4 h-4" />
          </button>
          <button onClick={handleSendImage} disabled={sending} aria-label="Envoyer l'image" className={GREEN_ICON}>
            {sending ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </button>
        </div>
      )}

      {error && <div className="shrink-0 mb-2"><Erreur message={error} /></div>}

      {/* Zone saisie */}
      {!imagePreview && (
        <div className="shrink-0 pt-3 border-t border-slate-200">
                    <div className="flex gap-2 items-end">
            {/* Image */}
            <button
              onClick={() => fileRef.current?.click()}
              type="button"
              className={GREY_ICON}
              aria-label="Envoyer une image"
              title="Envoyer une image"
            >
              <ImageIcon className="w-5 h-5" />
            </button>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleFileChange} />

            {/* Texte */}
            <textarea
              ref={inputRef}
              value={body}
              onChange={e => setBody(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Écrivez un message…"
              rows={2}
              aria-label="Message"
              className={`${AREA} flex-1 min-w-0`}
            />

            {/* Vocal */}
            <VoiceButton onSend={handleSendAudio} onError={setError} sending={sending} />

            {/* Envoyer texte */}
            <button
              onClick={handleSendText}
              disabled={!body.trim() || sending}
              type="button"
              aria-label="Envoyer"
              className={GREEN_ICON}
            >
              {sending ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            </button>
          </div>
          <p className="mt-1.5 text-xs text-slate-600">Réponse possible pendant 24 h après le dernier message du client.</p>
        </div>
      )}

      {showDelete && (
        <Confirmation title="Supprimer la conversation ?" subtitle={displayName} message="Tous les messages seront supprimés définitivement."
          actionLabel="Supprimer" danger onConfirm={handleDelete} onClose={() => setShowDelete(false)} />
      )}
    </div>
  );
}
