"use client";

import { useMemo, useState } from "react";
import qrcode from "qrcode-generator";
import { Download, Printer } from "lucide-react";
import { formatPrice } from "@/lib/utils";
import Fenetre, { Erreur } from "@/components/admin/Fenetre";
import { PRIMARY, SECONDARY } from "@/components/admin/ui";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://togolese.tg";

interface Props {
  product: { nom: string; reference: string; slug?: string | null; prix_unitaire: number };
  onClose: () => void;
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** Drawn here, as a PNG data address: nothing is asked of another site. */
function qrImage(text: string): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const cell = 10, margin = 4, modules = qr.getModuleCount();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = (modules + margin * 2) * cell;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#000";
  for (let row = 0; row < modules; row++) for (let col = 0; col < modules; col++) {
    if (qr.isDark(row, col)) ctx.fillRect((col + margin) * cell, (row + margin) * cell, cell, cell);
  }
  return canvas.toDataURL("image/png");
}

export default function ProductQRModal({ product, onClose }: Props) {
  const [error, setError] = useState("");
  const slug    = product.slug ?? product.reference;
  const pageUrl = `${SITE_URL}/products/${slug}`;
  const qrUrl   = useMemo(() => qrImage(pageUrl), [pageUrl]);

  function print() {
    setError("");
    const win = window.open("", "_blank", "width=600,height=800");
    if (!win) { setError("Le navigateur a bloqué la fenêtre d'impression."); return; }
    win.document.write(`<!DOCTYPE html>
      <html lang="fr">
      <head>
        <meta charset="utf-8" />
        <title>QR — ${escapeHtml(product.nom)}</title>
        <style>
          * { margin: 0; padding: 0; box-sizing: border-box; }
          body { font-family: sans-serif; display: flex; justify-content: center; align-items: center; min-height: 100vh; background: #fff; }
          .label { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 24px; border: 2px solid #e2e8f0; border-radius: 16px; width: 260px; }
          .label img { width: 180px; height: 180px; }
          .nom { font-size: 14px; font-weight: 700; color: #1e293b; text-align: center; }
          .ref, .site { font-size: 10px; color: #475569; }
          .prix { font-size: 18px; font-weight: 800; color: #065f46; }
          @media print { @page { margin: 0; size: 9cm 12cm; } body { min-height: unset; } }
        </style>
      </head>
      <body><div class="label">
        <img src="${escapeHtml(qrUrl)}" alt="" />
        <p class="nom">${escapeHtml(product.nom)}</p>
        <p class="ref">${escapeHtml(product.reference)}</p>
        <p class="prix">${escapeHtml(formatPrice(product.prix_unitaire))}</p>
        <p class="site">${escapeHtml(SITE_URL)}</p>
      </div></body>
      </html>`);
    win.document.close();
    win.focus();
    // Printed before the image is ready, the label would be empty
    const image = win.document.querySelector("img");
    const run   = () => { win.print(); win.close(); };
    if (!image || image.complete) setTimeout(run, 100);
    else { image.onload = run; image.onerror = () => { win.close(); setError("Le code n'a pas pu être chargé."); }; }
  }

  return (
    <Fenetre title="Code QR" subtitle={product.nom} onClose={onClose}>
      <div className="space-y-4">
        <div className="flex flex-col items-center gap-1 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qrUrl} alt={`Code QR de ${product.nom}`} width={200} height={200} className="rounded-[10px] bg-slate-100" />
          <p className="mt-2 text-xs text-slate-600">{product.reference}</p>
          <p className="text-lg font-bold text-slate-900 tabular-nums">{formatPrice(product.prix_unitaire)}</p>
          <p className="text-xs text-slate-500 break-all">{pageUrl}</p>
        </div>
        {error && <Erreur message={error} />}
        <div className="flex gap-2">
          <a href={qrUrl} download={`qr-${slug}.png`} className={`${PRIMARY} flex-1`}><Download className="w-4 h-4" /> Télécharger</a>
          <button type="button" onClick={print} className={`${SECONDARY} flex-1`}><Printer className="w-4 h-4" /> Imprimer</button>
        </div>
      </div>
    </Fenetre>
  );
}
