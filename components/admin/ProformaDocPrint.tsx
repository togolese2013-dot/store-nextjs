"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Printer, X } from "lucide-react";
import { montantEnLettres } from "@/lib/montant-en-lettres";
import { fontUrl } from "@/lib/theme-utils";
import { formatPrice } from "@/lib/utils";

export interface ProformaItem {
  nom:        string;
  reference?: string;
  qty:        number;
  prix:       number;
  total:      number;
}

export interface ProformaDocPrintProps {
  reference:     string;
  date:          string;
  client_nom:    string;
  client_tel?:   string | null;
  items:         ProformaItem[];
  sous_total:    number;
  remise?:       number;
  total:         number;
  valide_jusqu?: string | null;
  note?:         string | null;
  onClose:       () => void;
}

const SHOP = {
  adresse: "Kégué, derrière l'hôtel O'Balkan, Lomé, Togo",
  tel:     "+228 90 22 64 91",
  email:   "contact@togolese.fr",
};

// Only the document is printed: the page behind it is removed, not just hidden, so that a long
// list flows over several pages. The margins belong to the page, so every sheet gets them.
const PRINT_CSS = `
  @media print {
    @page { size: A4 portrait; margin: 12mm 13mm; }
    html, body { height: auto !important; overflow: visible !important; background: white !important; }
    body > *:not(#proforma-print) { display: none !important; }
  }
`;

const BOX       = "rounded-[12px] border border-[#bccac3] overflow-hidden";
const BOX_TITLE = "px-[17px] py-2 bg-[#f3f7f5] border-b border-[#bccac3] font-semibold";
const MUTED     = "text-[#5b6963]";
const CELL      = "py-3.5 align-top text-right whitespace-nowrap border-b border-[#dfe6e2]";
const HEAD      = "py-3 font-semibold text-right whitespace-nowrap";

function fmtDate(d: string) {
  return new Date(d).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
}

function Ligne({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-4">
      <span className={MUTED}>{label}</span>
      <span className={strong ? "font-semibold" : ""}>{children}</span>
    </div>
  );
}

export default function ProformaDocPrint({
  reference, date, client_nom, client_tel, items, sous_total, remise = 0, total, valide_jusqu, note, onClose,
}: ProformaDocPrintProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function print() {
    await document.fonts.ready;
    // Browsers name the PDF after the title of the page
    const title = document.title;
    document.title = `Proforma ${reference}`;
    window.addEventListener("afterprint", () => { document.title = title; }, { once: true });
    window.print();
  }

  return createPortal(
    <div id="proforma-print" role="dialog" aria-modal="true" aria-label={`Proforma ${reference}`}
      className="fixed inset-0 z-50 overflow-auto bg-black/70 p-4 pt-20 print:static print:overflow-visible print:bg-white print:p-0">
      {/* The shop's theme names this font without loading it */}
      <link rel="stylesheet" href={fontUrl("Montserrat")} />
      <style>{PRINT_CSS}</style>

      <div className="fixed top-4 right-4 z-10 flex items-center gap-2 print:hidden">
        <button type="button" autoFocus onClick={print}
          className="h-11 px-5 inline-flex items-center gap-2 rounded-[10px] bg-emerald-800 hover:bg-emerald-900 text-white text-sm font-semibold shadow-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white">
          <Printer className="w-4 h-4" /> Imprimer ou PDF
        </button>
        <button type="button" aria-label="Fermer" onClick={onClose}
          className="w-11 h-11 inline-flex items-center justify-center rounded-[10px] bg-white hover:bg-slate-100 text-slate-700 shadow-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* ── A4 sheet, scaled down to fit a phone ── */}
      <article className="font-[Montserrat,sans-serif] mx-auto w-[210mm] min-h-[297mm] px-[13mm] py-[12mm] flex flex-col bg-white text-[#16211c] text-[13.5px] leading-[1.55] tabular-nums [print-color-adjust:exact] [-webkit-print-color-adjust:exact] max-sm:[zoom:0.43] max-lg:[zoom:0.85] print:[zoom:1] print:w-auto print:min-h-[272mm] print:p-0">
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
          <div className="mt-6 mb-8 h-1 rounded-full bg-[linear-gradient(90deg,#065f46,#10b981_60%,#d1fae5)]" />

          <div className="mb-6 flex items-center justify-between gap-6">
            <h1 className="text-[37px] font-semibold leading-[1.1] tracking-[-1.2px]">Proforma</h1>
            <p className="px-4 py-1.5 rounded-[10px] border border-[#6fb79b] bg-[#ecfdf5] text-[#065f46] text-[15.5px] font-semibold tracking-[0.4px]">{reference}</p>
          </div>

          <div className="mb-7 grid grid-cols-2 gap-4">
            <section className={BOX}>
              <h2 className={BOX_TITLE}>Client</h2>
              <div className="px-[17px] py-3.5">
                <p className="text-[19px] font-semibold leading-snug text-[#065f46] break-words">{client_nom}</p>
                {client_tel && <p className="mt-1">{client_tel}</p>}
              </div>
            </section>
            <section className={BOX}>
              <h2 className={BOX_TITLE}>Offre</h2>
              <div className="px-[17px] py-3.5 space-y-2">
                <Ligne label="Émise le" strong>{fmtDate(date)}</Ligne>
                {valide_jusqu && <Ligne label="Valable jusqu'au" strong><span className="text-[#065f46]">{fmtDate(valide_jusqu)}</span></Ligne>}
              </div>
            </section>
          </div>
        </header>

        <table className="w-full border-separate border-spacing-0">
          <thead>
            <tr className="bg-[#065f46] [clip-path:inset(0_round_10px)] text-white">
              <th scope="col" className={`${HEAD} w-[62px] !text-center`}>Qté</th>
              <th scope="col" className={`${HEAD} !text-left`}>Produit</th>
              <th scope="col" className={`${HEAD} pl-4`}>Prix unitaire</th>
              <th scope="col" className={`${HEAD} pl-6 pr-[17px]`}>Montant</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, i) => (
              <tr key={i} className="break-inside-avoid">
                <td className={`${CELL} !text-center font-semibold`}>{item.qty}</td>
                <td className={`${CELL} !text-left !whitespace-normal`}>
                  <p className="text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">{item.nom}</p>
                  {item.reference && <p className={MUTED}>{item.reference}</p>}
                </td>
                <td className={`${CELL} pl-4`}>{formatPrice(item.prix)}</td>
                <td className={`${CELL} pl-6 pr-[17px] font-semibold`}>{formatPrice(item.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* ── Kept together, so the total is never cut or left without its signature ── */}
        <div className="flex-1 flex flex-col break-inside-avoid">
          <div className="mt-6 grid grid-cols-[minmax(0,1fr)_330px] gap-8 items-end">
            <div>
              <p className={MUTED}>Arrêté le présent proforma à la somme de</p>
              <p className="text-[15.5px] font-semibold leading-snug">{montantEnLettres(total)}</p>
            </div>
            <div className="rounded-[12px] border border-[#065f46] overflow-hidden">
              {remise > 0 && (
                <div className="px-[17px] py-3 space-y-1.5">
                  <Ligne label="Sous-total">{formatPrice(sous_total)}</Ligne>
                  <Ligne label="Remise">− {formatPrice(remise)}</Ligne>
                </div>
              )}
              <div className="px-[17px] py-3.5 flex items-baseline justify-between gap-4 bg-[#065f46] text-white font-semibold">
                <span className="text-[15.5px]">Total</span>
                <span className="text-[23px] leading-tight tracking-[-0.3px] whitespace-nowrap">{formatPrice(total)}</span>
              </div>
            </div>
          </div>
          {note && <p className="mt-6 whitespace-pre-line [overflow-wrap:anywhere]"><span className="font-semibold">Note :</span> {note}</p>}

          <div className="mt-auto pt-8">
            <p className="ml-auto w-[330px] h-[140px] text-center text-[15px] font-semibold">Signature et cachet</p>
          </div>
          <footer className="mt-6 pt-3.5 border-t-2 border-[#16211c] text-center">
            <p className="text-[15px] font-semibold">Merci pour votre confiance !</p>
            <p className={`text-[13px] ${MUTED}`}>Ce proforma n&apos;est pas une facture et n&apos;est pas une preuve de paiement.</p>
          </footer>
        </div>
      </article>
    </div>,
    document.body
  );
}
