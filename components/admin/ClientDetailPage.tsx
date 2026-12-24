"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, Eye, Mail, MapPin, Pencil, Phone, Plus } from "lucide-react";
import type { BoutiqueClient, Facture } from "@/lib/admin-db";
import { formatPrice } from "@/lib/utils";
import ClientFormModal from "@/components/admin/ClientFormModal";
import { ICON_BUTTON } from "@/components/admin/RowMenu";
import { GREEN, GREY, RED, Tag } from "@/components/admin/VentesTable";
import { CARD, PRIMARY, SECONDARY, TD, TH, TH_END, THEAD } from "@/components/admin/ui";

function derivedStatut(f: Facture): { label: string; color: string } {
  if (f.statut === "annule")                                    return { label: "Annulé", color: RED };
  if (f.statut_paiement === "paye_total" || f.statut === "paye") return { label: "Payé",   color: GREEN };
  if (f.statut === "valide")                                    return { label: "Validé", color: GREEN };
  return { label: "Brouillon", color: GREY };
}

const formatDate = (d: string) =>
  new Date(d).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

interface Props {
  client:   BoutiqueClient;
  factures: Facture[];
}

export default function ClientDetailPage({ client, factures }: Props) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const totalDu = factures.reduce((acc, f) => {
    if (f.statut === "annule") return acc;
    const paye = f.statut_paiement === "paye_total" ? f.total : (f.montant_acompte ?? 0);
    return acc + Math.max(0, f.total - paye);
  }, 0);
  const contacts = [
    { icon: Phone,  value: client.telephone },
    { icon: Mail,   value: client.email },
    { icon: MapPin, value: client.localisation },
  ].filter(c => c.value);

  const rows = factures.map(f => ({ f, statut: derivedStatut(f), reference: f.reference.replace(/-\d{4}$/, "") }));

  return (
    <div className="space-y-5 max-w-5xl">
      <div data-page-header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Link href="/admin/boutique-clients" aria-label="Retour aux clients" className="w-11 h-11 shrink-0 inline-flex items-center justify-center rounded-[10px] bg-slate-200/70 text-slate-700 hover:bg-slate-200 transition-colors">
            <ChevronLeft className="w-5 h-5" />
          </Link>
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-slate-900 leading-tight break-words">{client.nom}</h1>
            <p className="text-sm text-slate-600">{client.type_client === "professionnel" ? "Professionnel" : "Particulier"}</p>
          </div>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => setEditing(true)} className={`${SECONDARY} max-sm:flex-1`}><Pencil className="w-4 h-4" /> Modifier</button>
          <Link href="/admin/ventes/nouvelle" className={`${PRIMARY} max-sm:flex-1 max-sm:px-3 whitespace-nowrap`}><Plus className="w-4 h-4" /> Nouvelle vente</Link>
        </div>
      </div>

      <div className="grid lg:grid-cols-[300px_minmax(0,1fr)] gap-3 items-start">
        <div className="space-y-3">
          <section className="p-5 rounded-[12px] bg-emerald-800 text-white">
            <p className="text-sm text-emerald-100">Total dû</p>
            <p className="mt-0.5 text-3xl font-bold tabular-nums whitespace-nowrap">{formatPrice(totalDu)}</p>
            {client.solde !== 0 && <p className="mt-1 text-sm text-emerald-100">Solde du compte : <span className="font-semibold tabular-nums whitespace-nowrap">{formatPrice(client.solde)}</span></p>}
          </section>
          <section className={`${CARD} p-5 space-y-3`}>
            <h2 className="font-bold text-slate-900">Coordonnées</h2>
            {contacts.length === 0 && <p className="text-sm text-slate-600">Aucune coordonnée</p>}
            {contacts.map(({ icon: Icon, value }) => (
              <p key={value} className="flex items-center gap-2.5 text-sm text-slate-700 min-w-0"><Icon className="w-4 h-4 text-slate-500 shrink-0" /><span className="min-w-0 break-words">{value}</span></p>
            ))}
            {client.notes && (
              <div className="pt-3 border-t border-slate-200">
                <p className="text-sm font-semibold text-slate-700">Note</p>
                <p className="mt-0.5 text-sm text-slate-700 whitespace-pre-line break-words">{client.notes}</p>
              </div>
            )}
          </section>
        </div>

        <section className="min-w-0 space-y-2">
          <h2 className="font-bold text-slate-900">Ventes <span className="font-semibold text-slate-600 tabular-nums">{factures.length}</span></h2>
          {factures.length === 0 ? (
            <p className={`${CARD} py-16 text-center text-sm text-slate-600`}>Aucune vente enregistrée</p>
          ) : (
            <>
              <div className="md:hidden grid gap-2">
                {rows.map(({ f, statut, reference }) => (
                  <Link key={f.id} href={`/admin/ventes/${f.id}`} className={`${CARD} block p-3.5 active:bg-slate-50`}>
                    <span className="flex items-center justify-between gap-2 text-xs text-slate-600">{formatDate(f.created_at)}<Tag {...statut} /></span>
                    <span className="mt-1 flex items-baseline justify-between gap-3">
                      <span className="font-semibold text-slate-900">{reference}</span>
                      <span className="text-lg font-bold text-slate-900 tabular-nums">{formatPrice(f.total)}</span>
                    </span>
                    {f.vendeur && <span className="block text-sm text-slate-600">{f.vendeur}</span>}
                  </Link>
                ))}
              </div>
              <div className={`hidden md:block ${CARD} overflow-x-auto`}>
                <table className="w-full text-sm">
                  <thead className={THEAD}>
                    <tr>
                      <th scope="col" className={TH}>Référence</th>
                      <th scope="col" className={TH}>Date</th>
                      <th scope="col" className={TH_END}>Montant</th>
                      <th scope="col" className={TH}>Statut</th>
                      <th scope="col" className={TH}>Vendeur</th>
                      <th scope="col" className={TH_END}>Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map(({ f, statut, reference }) => (
                      <tr key={f.id} onClick={() => router.push(`/admin/ventes/${f.id}`)} className="cursor-pointer hover:bg-slate-50 transition-colors">
                        <td className={`${TD} font-semibold text-slate-900 whitespace-nowrap`}>{reference}</td>
                        <td className={`${TD} text-slate-600 whitespace-nowrap`}>{formatDate(f.created_at)}</td>
                        <td className={`${TD} text-right font-bold text-slate-900 tabular-nums whitespace-nowrap`}>{formatPrice(f.total)}</td>
                        <td className={TD}><Tag {...statut} /></td>
                        <td className={`${TD} text-slate-700`}>{f.vendeur ?? "—"}</td>
                        <td className="px-2 py-2 text-right">
                          <Link href={`/admin/ventes/${f.id}`} onClick={e => e.stopPropagation()} aria-label={`Voir le détail de ${reference}`} title="Voir le détail" className={ICON_BUTTON}><Eye className="w-4 h-4" /></Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      </div>

      {editing && <ClientFormModal client={client} onClose={() => setEditing(false)} onSaved={() => router.refresh()} />}
    </div>
  );
}
