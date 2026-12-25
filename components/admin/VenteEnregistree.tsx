"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, CloudOff, MessageCircle, Plus, Printer } from "lucide-react";
import BoutiqueDocPrint from "@/components/admin/BoutiqueDocPrint";
import { CARD, PRIMARY, SECONDARY } from "@/components/admin/ui";
import { MODES } from "@/components/admin/VentesTable";
import { lienRecu, type Recu } from "@/lib/recu";
import { formatPoints } from "@/lib/clients-regles";
import { formatPrice } from "@/lib/utils";
import type { ModeVente } from "@/lib/ventes-regles";

export interface VenteFaite extends Recu {
  id:        number | null; // null: kept on the device until the internet is back
  date:      string;
  sousTotal: number;
  adresse:   string;
  paiements: { mode: ModeVente; montant: number }[];
  articles:  { nom: string; reference: string; qty: number; prix: number; total: number; prix_normal?: number; pack?: string }[];
}

/** Shown right after a sale: receipt, printing, next sale. */
export default function VenteEnregistree({ vente, onNext }: { vente: VenteFaite; onNext: () => void }) {
  const [printing, setPrinting] = useState(false);
  const saved = vente.id !== null;
  const lien  = saved ? lienRecu(vente) : null;
  const reste = vente.total - vente.paye;

  return (
    <div className="max-w-md mx-auto space-y-2.5">
      <section role="status" className={`rounded-[12px] p-6 text-center ${saved ? "bg-emerald-800 text-white" : "bg-amber-100 text-amber-800"}`}>
        <span className={`w-12 h-12 mx-auto flex items-center justify-center rounded-full ${saved ? "bg-white text-emerald-800" : "bg-white"}`}>
          {saved ? <Check className="w-6 h-6" /> : <CloudOff className="w-6 h-6" />}
        </span>
        <h1 className="mt-3 text-lg font-bold">{saved ? "Vente enregistrée" : "Vente gardée sur cet appareil"}</h1>
        {!saved && <p className="mt-1 text-sm">Elle sera envoyée au retour de la connexion. N&apos;effacez pas les données du navigateur d&apos;ici là.</p>}
        {!saved && <p className="mt-2 text-sm font-semibold">Numéro provisoire {vente.reference}</p>}
        <p className={`mt-3 text-sm ${saved ? "text-emerald-100" : ""}`}>{reste > 0 ? "Total de la vente" : "Total payé"}</p>
        <p className="text-[32px] font-bold leading-tight tabular-nums">{formatPrice(vente.total)}</p>
        <p className={`mt-1 text-sm tabular-nums ${saved ? "text-emerald-100" : ""}`}>
          {vente.paiements.map(p => `${MODES[p.mode]}${vente.paiements.length > 1 || reste > 0 ? ` ${formatPrice(p.montant)}` : ""}`).join(" + ")}
          {reste > 0 && <span className="block font-semibold">Reste à payer {formatPrice(reste)}</span>}
        </p>
      </section>

      <section className={`${CARD} p-5 text-sm`}>
        <p className="font-semibold text-slate-900 break-words">{vente.client_nom}</p>
        <p className="text-slate-600">{vente.client_tel}</p>
        <ul className="mt-3 pt-3 border-t border-slate-200 space-y-1.5">
          {vente.articles.map((a, i) => (
            <li key={i} className="flex justify-between gap-3"><span className="min-w-0 break-words text-slate-600">{a.qty} × {a.nom}</span><span className="shrink-0 font-semibold text-slate-900 tabular-nums">{formatPrice(a.total)}</span></li>
          ))}
          {vente.remise > 0 && <li className="flex justify-between gap-3"><span className="text-slate-600">Remise</span><span className="font-semibold text-slate-900 tabular-nums">− {formatPrice(vente.remise)}</span></li>}
          {vente.coupon && <li className="flex justify-between gap-3"><span className="text-slate-600">Coupon {vente.coupon.code}</span><span className="font-semibold text-slate-900 tabular-nums">− {formatPrice(vente.coupon.montant)}</span></li>}
          {vente.points && <li className="flex justify-between gap-3"><span className="text-slate-600">{formatPoints(vente.points.nombre)}</span><span className="font-semibold text-slate-900 tabular-nums">− {formatPrice(vente.points.montant)}</span></li>}
        </ul>
      </section>

      <div className="grid grid-cols-2 gap-2">
        {lien && <a href={lien} target="_blank" rel="noopener noreferrer" className={`${PRIMARY} col-span-2`}><MessageCircle className="w-4 h-4" /> Envoyer le reçu</a>}
        <button type="button" onClick={() => setPrinting(true)} className={SECONDARY}><Printer className="w-4 h-4" /> Imprimer</button>
        <button type="button" onClick={onNext} className={SECONDARY}><Plus className="w-4 h-4" /> Autre vente</button>
        {saved && <Link href={`/admin/ventes/${vente.id}`} className="col-span-2 py-2 text-center text-sm font-semibold text-emerald-800 hover:underline">Voir la vente</Link>}
      </div>

      {printing && (
        <BoutiqueDocPrint type="facture" format="A5" reference={vente.reference} date={vente.date} client_nom={vente.client_nom} client_tel={vente.client_tel}
          items={vente.articles} sous_total={vente.sousTotal} remise={vente.remise} coupon={vente.coupon} points={vente.points} total={vente.total}
          mode_paiement={vente.paiements.length > 1 ? "mixte" : vente.paiements[0]?.mode} statut_paiement={reste <= 0 ? "paye_total" : vente.paye > 0 ? "acompte" : "non_paye"}
          adresse_livraison={vente.adresse || null} onClose={() => setPrinting(false)} />
      )}
    </div>
  );
}
