"use client";

import { useEffect, useRef, useState } from "react";
import jsQR from "jsqr";
import { AlertTriangle, Check } from "lucide-react";
import Fenetre from "@/components/admin/Fenetre";
import { PRIMARY } from "@/components/admin/ui";

export interface ScanResult { ok: boolean; titre: string; detail: string }

const READ_EVERY_MS = 150, SAME_CODE_MS = 2_000;

/** Reads the QR labels with the camera, one product after the other. */
export default function ScanProduits({ articles, onCode, onClose }: {
  articles: number; onCode: (code: string) => ScanResult; onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const handler = useRef(onCode);
  handler.current = onCode;
  const [error,  setError]  = useState("");
  const [result, setResult] = useState<ScanResult | null>(null);

  useEffect(() => {
    let stream: MediaStream | null = null, timer: ReturnType<typeof setTimeout>, stopped = false;
    let last = { code: "", at: 0 };
    const canvas  = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });

    function read() {
      const v = video.current;
      if (stopped) return;
      if (v && context && v.readyState >= v.HAVE_CURRENT_DATA && v.videoWidth > 0) {
        // Small picture: enough for a label, and quick on modest phones
        const scale   = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
        canvas.width  = Math.round(v.videoWidth * scale);
        canvas.height = Math.round(v.videoHeight * scale);
        context.drawImage(v, 0, 0, canvas.width, canvas.height);
        const code = jsQR(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: "dontInvert" })?.data;
        if (code && (code !== last.code || Date.now() - last.at > SAME_CODE_MS)) {
          const found = handler.current(code);
          setResult(found);
          if (found.ok) navigator.vibrate?.(60);
        }
        // The delay runs from the last sight of the label: held still, it counts once
        if (code) last = { code, at: Date.now() };
      }
      timer = setTimeout(read, READ_EVERY_MS);
    }

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) { setError("La caméra n'est pas disponible sur cet appareil."); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (stopped || !video.current) { stream.getTracks().forEach(t => t.stop()); return; }
        video.current.srcObject = stream;
        await video.current.play();
        read();
      } catch (err) {
        if (stopped) return;
        setError((err as DOMException).name === "NotAllowedError"
          ? "La caméra est bloquée. Autorisez-la pour ce site dans le navigateur."
          : "La caméra n'a pas pu démarrer.");
      }
    }
    start();
    return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach(t => t.stop()); };
  }, []);

  return (
    <Fenetre title="Scanner" subtitle="Placez l'étiquette du produit devant la caméra." onClose={onClose}>
      <div className="space-y-4">
        {error ? (
          <p role="alert" className="flex items-center gap-2 px-3 py-2.5 bg-red-100 rounded-[10px] text-red-800 text-sm"><AlertTriangle className="w-4 h-4 shrink-0" /> {error}</p>
        ) : (
          <div className="relative aspect-square rounded-[12px] overflow-hidden bg-slate-900">
            <video ref={video} muted playsInline className="w-full h-full object-cover" />
            <div aria-hidden="true" className="absolute inset-[18%] rounded-[12px] ring-4 ring-white/80" />
          </div>
        )}
        <div aria-live="polite">
          {result && (
            <div className={`flex items-center gap-2.5 px-3 py-2.5 rounded-[10px] text-sm ${result.ok ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>
              {result.ok ? <Check className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
              <p className="min-w-0"><b className="block font-semibold break-words">{result.titre}</b>{result.detail}</p>
            </div>
          )}
        </div>
        <button type="button" onClick={onClose} className={`${PRIMARY} w-full`}>Terminer ({articles} article{articles > 1 ? "s" : ""})</button>
      </div>
    </Fenetre>
  );
}
