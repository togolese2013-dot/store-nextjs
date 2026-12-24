"use client";

import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ImagePlus, Loader2, X } from "lucide-react";
import { uploadImages } from "@/lib/upload-images";
import { LABEL } from "@/components/admin/ui";

const ACCEPT = "image/jpeg,image/png,image/webp";
const SMALL  = "absolute w-7 h-7 inline-flex items-center justify-center rounded-[8px] bg-white/95 text-slate-700 shadow-sm hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600";
const ZONE   = "bg-slate-200/70 text-slate-600 hover:bg-slate-200 transition-colors cursor-pointer focus-within:ring-2 focus-within:ring-emerald-600";
const message = (err: unknown) => err instanceof Error ? err.message : "La photo n'a pas été envoyée.";

/** Small square photo of a variant, with its upload. */
export function PhotoVariante({ url, onChange, onError }: { url: string; onChange: (url: string) => void; onError: (message: string) => void }) {
  const [busy, setBusy] = useState(false);

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true); onError("");
    try { onChange((await uploadImages([file]))[0]); }
    catch (err) { onError(message(err)); }
    setBusy(false);
  }

  return (
    <div className="shrink-0 text-center">
      <label title="Photo de la variante" className={`relative w-11 h-11 inline-flex items-center justify-center rounded-[10px] overflow-hidden ${ZONE}`}>
        {busy ? <Loader2 className="w-4 h-4 animate-spin" />
          // eslint-disable-next-line @next/next/no-img-element
          : url ? <img src={url} alt="" className="w-full h-full object-cover" />
          : <ImagePlus className="w-4 h-4" />}
        <span className="sr-only">Photo de la variante</span>
        <input type="file" accept={ACCEPT} onChange={pick} disabled={busy} className="sr-only" />
      </label>
      {url && !busy && <button type="button" onClick={() => onChange("")} className="block w-11 mt-1 text-xs text-red-700 underline underline-offset-2">Ôter</button>}
    </div>
  );
}

interface Props {
  main:     string;
  others:   string[];
  onMain:   (url: string) => void;
  onOthers: (change: (urls: string[]) => string[]) => void;
  /** True while photos are being sent: the form waits before saving */
  onBusy:   (busy: boolean) => void;
  onError:  (message: string) => void;
}

/** Photos of a product: the main one, then the others in the order of the product page. */
export default function PhotosProduit({ main, others, onMain, onOthers, onBusy, onError }: Props) {
  const [sending, setSending] = useState<"main" | "others" | null>(null);
  const dragged = useRef<number | null>(null);

  async function send(kind: "main" | "others", e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (!files.length) return;
    setSending(kind); onBusy(true); onError("");
    try {
      const urls = await uploadImages(files);
      if (kind === "main") onMain(urls[0]); else onOthers(list => [...list, ...urls]);
    } catch (err) { onError(message(err)); }
    setSending(null); onBusy(false);
  }

  const move = (from: number, to: number) => onOthers(list => {
    const next = [...list];
    next.splice(to, 0, ...next.splice(from, 1));
    return next;
  });

  return (
    <div className="grid grid-cols-[120px_minmax(0,1fr)] md:grid-cols-1 gap-4 content-start">
      <div>
        <p className={LABEL}>Photo principale</p>
        <div className="relative">
          <label className={`relative flex flex-col items-center justify-center gap-2 aspect-square rounded-[12px] overflow-hidden text-center ${ZONE} ${sending ? "pointer-events-none" : ""}`}>
            {sending === "main" ? <Loader2 className="w-6 h-6 animate-spin" />
              // eslint-disable-next-line @next/next/no-img-element
              : main ? <img src={main} alt="Photo principale" className="w-full h-full object-contain" />
              : <><ImagePlus className="w-6 h-6" /><span className="px-2 text-xs font-semibold">Choisir une photo</span></>}
            <input type="file" accept={ACCEPT} onChange={e => send("main", e)} disabled={sending !== null} className="sr-only" />
          </label>
          {main && !sending && (
            <button type="button" aria-label="Supprimer la photo principale" onClick={() => onMain("")} className={`${SMALL} top-1.5 right-1.5`}><X className="w-4 h-4" /></button>
          )}
        </div>
      </div>

      <div>
        <p className={LABEL}>Autres photos</p>
        <div className="grid grid-cols-2 gap-2">
          {others.map((url, i) => (
            <div key={url + i} draggable
              onDragStart={() => { dragged.current = i; }}
              onDragEnd={() => { dragged.current = null; }}
              onDragOver={e => {
                e.preventDefault();
                if (dragged.current === null || dragged.current === i) return;
                move(dragged.current, i);
                dragged.current = i;
              }}
              className="relative aspect-square rounded-[10px] overflow-hidden bg-slate-100 cursor-grab">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt={`Photo ${i + 2}`} className="w-full h-full object-cover" />
              <button type="button" aria-label={`Supprimer la photo ${i + 2}`} onClick={() => onOthers(list => list.filter((_, n) => n !== i))} className={`${SMALL} top-1 right-1`}><X className="w-3.5 h-3.5" /></button>
              {i > 0 && <button type="button" aria-label={`Avancer la photo ${i + 2}`} onClick={() => move(i, i - 1)} className={`${SMALL} bottom-1 left-1`}><ChevronLeft className="w-3.5 h-3.5" /></button>}
              {i < others.length - 1 && <button type="button" aria-label={`Reculer la photo ${i + 2}`} onClick={() => move(i, i + 1)} className={`${SMALL} bottom-1 right-1`}><ChevronRight className="w-3.5 h-3.5" /></button>}
            </div>
          ))}
          <label className={`flex flex-col items-center justify-center gap-1 aspect-square rounded-[10px] text-xs font-semibold ${ZONE} ${sending ? "pointer-events-none" : ""}`}>
            {sending === "others" ? <Loader2 className="w-5 h-5 animate-spin" /> : <ImagePlus className="w-5 h-5" />} Ajouter
            <input type="file" multiple accept={ACCEPT} onChange={e => send("others", e)} disabled={sending !== null} className="sr-only" />
          </label>
        </div>
      </div>
    </div>
  );
}
