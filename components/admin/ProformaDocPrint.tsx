"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Printer, X } from "lucide-react";
import type { Devis } from "@/lib/admin-db";
import { montantEnLettres } from "@/lib/montant-en-lettres";
import { ECHELLES, SHOP, dateLongue, estSerre } from "@/lib/proforma";
import { parseItems } from "@/lib/recu";
import { formatPrice } from "@/lib/utils";

// Same files as the PDF. "swap" shows the text while they load.
const FONTS = ([["Regular", 400], ["SemiBold", 600], ["Bold", 700]] as const).map(([name, weight]) =>
  `@font-face { font-family: "Montserrat PDF"; src: url("/fonts/Montserrat-${name}.ttf") format("truetype"); font-weight: ${weight}; font-display: swap; }`).join("\n");

const BOX       = "rounded-[12px] border border-[#bccac3] overflow-hidden";
const BOX_TITLE = "px-[17px] py-2 bg-[#f3f7f5] border-b border-[#bccac3] font-semibold";
const TITLE     = { fontFamily: "inherit" }; // the site gives its titles another font
const MUTED     = "text-[#5b6963]";
const CELL      = "py-3.5 align-top text-right whitespace-nowrap border-b border-[#dfe6e2]";
const HEAD      = "py-3 font-semibold text-right whitespace-nowrap";

function Ligne({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-4">
      <span className={MUTED}>{label}</span>
      <span className={strong ? "font-semibold" : ""}>{children}</span>
    </div>
  );
}

/** iPads present themselves as Macs, with a touch screen. */
const isApplePhone = () => /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

export default function ProformaDocPrint({ devis, onClose }: { devis: Devis; onClose: () => void }) {
  const { reference, client_nom, client_tel, valide_jusqu, note } = devis;
  const items = parseItems(devis.items);
  const serre = estSerre(items.length);

  // Smaller and smaller until the sheet fits on one page, as the PDF does
  const sheet = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  const [fontsReady, setFontsReady] = useState(false);
  const echelle = ECHELLES[step] ?? 1;
  useEffect(() => { document.fonts.ready.then(() => setFontsReady(true)); }, []);
  useLayoutEffect(() => {
    const el = sheet.current;
    if (el && step < ECHELLES.length && el.scrollHeight > el.clientHeight + 1) setStep(step + 1);
  }, [step, fontsReady]);
  const cell    = `${CELL} ${serre ? "!py-2" : ""}`;
  // Amounts of the database come as text
  const remise = Number(devis.remise), total = Number(devis.total);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  // The PDF is fetched ahead: iPhones only open their share sheet right from a tap
  const url = `/admin/proforma/${devis.id}/pdf`;
  const [file, setFile] = useState<File | null>(null);
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => link.current?.focus(), []);
  useEffect(() => {
    if (!isApplePhone()) return;
    const stop = new AbortController();
    fetch(url, { signal: stop.signal })
      .then(res => res.ok && res.headers.get("Content-Type") === "application/pdf" ? res.blob() : null)
      .then(blob => { if (blob) setFile(new File([blob], `Proforma-${reference}.pdf`, { type: "application/pdf" })); })
      .catch(() => { /* the link still opens the PDF */ });
    return () => stop.abort();
  }, [url, reference]);

  /** iPhone: the sheet with "Print", "Save to Files" and WhatsApp. Elsewhere the link opens the PDF. */
  function open(e: React.MouseEvent) {
    if (!file || !navigator.canShare?.({ files: [file] })) return;
    e.preventDefault();
    navigator.share({ files: [file] }).catch((err: unknown) => {
      if (!(err instanceof DOMException && err.name === "AbortError")) window.location.assign(url);
    });
  }

  return createPortal(
    <div id="proforma-print" role="dialog" aria-modal="true" aria-label={`Proforma ${reference}`}
      className="fixed inset-0 z-50 overflow-auto bg-black/70 p-4 pt-20">
      <style>{FONTS}</style>

      <div className="fixed top-4 right-4 z-10 flex items-center gap-2">
        <a href={url} target="_blank" rel="noopener" onClick={open} ref={link}
          className="h-11 px-5 inline-flex items-center gap-2 rounded-[10px] bg-emerald-800 hover:bg-emerald-900 text-white text-sm font-semibold shadow-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white">
          <Printer className="w-4 h-4" /> Imprimer ou PDF
        </a>
        <button type="button" aria-label="Fermer" onClick={onClose}
          className="w-11 h-11 inline-flex items-center justify-center rounded-[10px] bg-white hover:bg-slate-100 text-slate-700 shadow-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* ── Same sheet as the PDF (lib/pdf/ProformaDocument), scaled down to fit a phone ── */}
      <article className="[font-family:'Montserrat_PDF',Montserrat,sans-serif] mx-auto w-[210mm] px-[13mm] py-[12mm] bg-white text-[#16211c] text-[13.5px] leading-[1.55] max-sm:[zoom:0.43] max-lg:[zoom:0.85]">
        <div ref={sheet} className="flex flex-col" style={{ zoom: echelle, [step < ECHELLES.length ? "height" : "minHeight"]: `${273 / echelle}mm` }}>
        <header>
          <div className="flex items-center justify-between gap-6">
            <div className="flex items-center gap-4">
              <div className="w-[60px] h-[60px] shrink-0 inline-flex items-center justify-center rounded-[14px] bg-[#065f46] text-white text-[29px] font-bold">T</div>
              <div>
                <p className="text-[29px] font-bold leading-[1.15] tracking-[-0.8px]">Togolese.</p>
                <p className={MUTED}>togolese.tg · Vente et distribution</p>
              </div>
            </div>
            <div className="text-right leading-[1.75]">
              <p>{SHOP.adresse}</p>
              <p><span className="font-semibold text-[#065f46]">Tél :</span> {SHOP.tel}</p>
              <p><span className="font-semibold text-[#065f46]">Email :</span> {SHOP.email}</p>
            </div>
          </div>
          <div className={`${serre ? "mt-4 mb-5" : "mt-6 mb-8"} h-1 rounded-full bg-[linear-gradient(90deg,#065f46,#10b981_60%,#d1fae5)]`} />

          <div className={`${serre ? "mb-4" : "mb-6"} flex items-center justify-between gap-6`}>
            <h1 style={TITLE} className="text-[37px] font-semibold leading-[1.1] tracking-[-1.2px]">Proforma</h1>
            <p className="px-4 py-1.5 rounded-[10px] border border-[#6fb79b] bg-[#ecfdf5] text-[#065f46] text-[15.5px] font-semibold tracking-[0.4px]">{reference}</p>
          </div>

          <div className={`${serre ? "mb-5" : "mb-7"} grid grid-cols-2 gap-4`}>
            <section className={BOX}>
              <h2 style={TITLE} className={BOX_TITLE}>Client</h2>
              <div className="px-[17px] py-3.5">
                <p className="text-[19px] font-semibold leading-snug text-[#065f46] break-words">{client_nom}</p>
                {client_tel && <p className="mt-1">{client_tel}</p>}
              </div>
            </section>
            <section className={BOX}>
              <h2 style={TITLE} className={BOX_TITLE}>Offre</h2>
              <div className="px-[17px] py-3.5 space-y-2">
                <Ligne label="Émise le" strong>{dateLongue(devis.created_at)}</Ligne>
                {valide_jusqu && <Ligne label="Valable jusqu'au" strong><span className="text-[#065f46]">{dateLongue(valide_jusqu)}</span></Ligne>}
              </div>
            </section>
          </div>
        </header>

        <table className="w-full border-separate border-spacing-0">
          <thead>
            <tr className="bg-[#065f46] [&>th]:shadow-[0_0_0_1px_#065f46] [clip-path:inset(0_round_10px)] text-white">
              <th scope="col" className={`${HEAD} w-[62px] !text-center`}>Qté</th>
              <th scope="col" className={`${HEAD} !text-left`}>Produit</th>
              <th scope="col" className={`${HEAD} pl-4`}>Prix unitaire</th>
              <th scope="col" className={`${HEAD} pl-6 pr-[17px]`}>Montant</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, i) => (
              <tr key={i}>
                <td className={`${cell} !text-center font-semibold`}>{item.qty}</td>
                <td className={`${cell} !text-left !whitespace-normal`}>
                  <p className="text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">{item.nom}</p>
                  {item.reference && <p className={MUTED}>{item.reference}</p>}
                </td>
                <td className={`${cell} pl-4`}>{formatPrice(item.prix)}</td>
                <td className={`${cell} pl-6 pr-[17px] font-semibold`}>{formatPrice(item.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* ── Kept together, so the total is never cut or left without its signature ── */}
        <div className="flex-1 flex flex-col">
          <div className={`${serre ? "mt-4" : "mt-6"} grid grid-cols-[minmax(0,1fr)_330px] gap-8 items-end`}>
            <div>
              <p className={MUTED}>Arrêté le présent proforma à la somme de</p>
              <p className="text-[15.5px] font-semibold leading-snug">{montantEnLettres(total)}</p>
            </div>
            <div className="rounded-[12px] border border-[#065f46] overflow-hidden">
              {remise > 0 && (
                <div className="px-[17px] py-3 space-y-1.5">
                  <Ligne label="Sous-total">{formatPrice(Number(devis.sous_total))}</Ligne>
                  <Ligne label="Remise">− {formatPrice(remise)}</Ligne>
                </div>
              )}
              <div className="px-[17px] py-3.5 flex items-baseline justify-between gap-4 bg-[#065f46] text-white font-semibold">
                <span className="text-[15.5px]">Total</span>
                <span className="text-[23px] leading-tight tracking-[-0.3px] whitespace-nowrap">{formatPrice(total)}</span>
              </div>
            </div>
          </div>
          {note && <p className={`${serre ? "mt-4" : "mt-6"} whitespace-pre-line [overflow-wrap:anywhere]`}><span className="font-semibold">Note :</span> {note}</p>}

          <div className={`mt-auto ${serre ? "pt-4" : "pt-8"}`}>
            <p className={`ml-auto w-[330px] ${serre ? "h-[100px]" : "h-[140px]"} text-center text-[15px] font-semibold`}>Signature et cachet</p>
          </div>
          <footer className={`${serre ? "mt-3 pt-2.5" : "mt-6 pt-3.5"} border-t-2 border-[#16211c] text-center`}>
            <p className="text-[15px] font-semibold">Merci pour votre confiance !</p>
            <p className={`text-[13px] ${MUTED}`}>Ce proforma n&apos;est pas une facture et n&apos;est pas une preuve de paiement.</p>
          </footer>
        </div>
        </div>
      </article>
    </div>,
    document.body
  );
}
