"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, Pencil, Plus } from "lucide-react";
import type { FicheClient, VenteClient } from "@/lib/clients-suivi";
import type { MouvementPoints, SoldePoints } from "@/lib/fidelite";
import { formatAnniversaire, valeurPoints } from "@/lib/clients-regles";
import { formatPrice } from "@/lib/utils";
import ChiffreClient from "@/components/admin/ChiffreClient";
import ClientFormModal from "@/components/admin/ClientFormModal";
import HistoriquePoints from "@/components/admin/HistoriquePoints";
import SegmentTag from "@/components/admin/SegmentTag";
import TabBar from "@/components/admin/TabBar";
import { AMBER, GREEN, GREY, RED, Tag } from "@/components/admin/VentesTable";
import { CARD, PRIMARY, SECONDARY, TD, TH, TH_END, THEAD } from "@/components/admin/ui";

function statutOf(f: VenteClient): { label: string; color: string } {
  if (f.retour_de)                return { label: "Retour", color: GREY };
  if (f.statut === "annule")      return { label: "Annulé", color: RED };
  if (f.statut === "brouillon")   return { label: "Brouillon", color: GREY };
  if (f.statut === "paye" || f.statut_paiement === "paye_total" || f.statut_paiement === "paye") return { label: "Payé", color: GREEN };
  return Number(f.montant_acompte) > 0 ? { label: "Acompte", color: AMBER } : { label: "Non payé", color: RED };
}

const formatDate = (d: string) => new Date(d).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
const depuis     = (jours: number) => (jours <= 0 ? "aujourd'hui" : jours === 1 ? "hier" : `il y a ${jours} jours`);

type Onglet = "achats" | "points" | "produits" | "coordonnees";

export default function ClientDetailPage({ fiche, points, mouvements }: { fiche: FicheClient; points: SoldePoints; mouvements: MouvementPoints[] }) {
  const { client, segment, achats, reste, ventes, produits, site } = fiche;
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [onglet,  setOnglet]  = useState<Onglet>("achats");

  const rows = ventes.map(f => ({
    f, statut: statutOf(f), reference: f.reference.replace(/-\d{4}$/, ""), origine: f.source === "site_order" ? "Site" : "Boutique",
    points: f.points > 0 ? `+ ${f.points.toLocaleString("fr-FR")}` : "—",
  }));
  const adresse = client.localisation || site.adresse;
  const notes   = client.notes || site.notes;
  const coordonnees = [
    { label: "Téléphone",    value: client.telephone },
    { label: "Email",        value: client.email },
    { label: "Adresse",      value: adresse },
    { label: "Anniversaire", value: client.anniversaire && formatAnniversaire(client.anniversaire) },
    { label: "Type",         value: client.type_client === "professionnel" ? "Professionnel" : "Particulier" },
    ...(client.solde_manuel !== 0 ? [{ label: "Solde du compte", value: formatPrice(client.solde_manuel) }] : []),
  ];

  return (
    <div className="space-y-3.5 max-w-5xl">
      <div data-page-header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Link href="/admin/boutique-clients" aria-label="Retour aux clients" className="w-11 h-11 shrink-0 inline-flex items-center justify-center rounded-[10px] bg-slate-200/70 text-slate-700 hover:bg-slate-200 transition-colors">
            <ChevronLeft className="w-5 h-5" />
          </Link>
          <div className="min-w-0">
            <h1 className="mb-1 text-xl font-bold text-slate-900 leading-tight break-words">{client.nom}</h1>
            <SegmentTag segment={segment} />
          </div>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => setEditing(true)} className={`${SECONDARY} max-sm:flex-1`}><Pencil className="w-4 h-4" /> Modifier</button>
          <Link href="/admin/ventes/nouvelle" className={`${PRIMARY} max-sm:flex-1 max-sm:px-3 whitespace-nowrap`}><Plus className="w-4 h-4" /> Nouvelle vente</Link>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
        <ChiffreClient label="Total acheté" value={formatPrice(achats.total)} detail={`${achats.achats} achat${achats.achats > 1 ? "s" : ""}`} />
        <ChiffreClient label="Panier moyen" value={formatPrice(achats.achats > 0 ? Math.round(achats.total / achats.achats) : 0)}
          detail={achats.jours === null ? "Aucun achat" : `Dernier achat ${depuis(achats.jours)}`} />
        <ChiffreClient label="Points" value={points.solde.toLocaleString("fr-FR")} detail={`${formatPrice(valeurPoints(Math.max(0, points.solde)))} de réduction`} />
        <ChiffreClient label="Reste à payer" value={formatPrice(reste)} detail={reste > 0 ? "Sur ses achats" : "Aucune dette"} />
      </div>

      <TabBar active={onglet} onChange={key => setOnglet(key as Onglet)} tabs={[
        { key: "achats", label: "Achats", count: achats.achats },
        { key: "points", label: "Points" },
        { key: "produits", label: "Produits préférés" },
        { key: "coordonnees", label: "Coordonnées" },
      ]} />

      {onglet === "achats" && (rows.length === 0 ? (
        <p className={`${CARD} py-16 text-center text-sm text-slate-600`}>Aucun achat enregistré</p>
      ) : (
        <>
          <div className="md:hidden grid gap-2">
            {rows.map(({ f, statut, reference, origine, points: gain }) => (
              <Link key={f.id} href={`/admin/ventes/${f.id}`} className={`${CARD} block p-3.5 active:bg-slate-50`}>
                <span className="flex items-center justify-between gap-2 text-xs text-slate-600">{formatDate(f.created_at)}, {origine}<Tag {...statut} /></span>
                <span className="mt-1.5 flex items-baseline justify-between gap-3 text-slate-900">
                  <span className="font-semibold">{reference}</span>
                  <span className="font-bold tabular-nums whitespace-nowrap">{formatPrice(f.net)}</span>
                </span>
                {f.points > 0 && <span className="block text-xs font-semibold text-emerald-700">{gain} points</span>}
              </Link>
            ))}
          </div>
          <div className={`max-md:hidden ${CARD} overflow-x-auto`}>
            <table className="w-full text-sm">
              <thead className={THEAD}>
                <tr>
                  <th scope="col" className={TH}>Date</th>
                  <th scope="col" className={TH}>Vente</th>
                  <th scope="col" className={TH}>Origine</th>
                  <th scope="col" className={TH}>Statut</th>
                  <th scope="col" className={TH_END}>Points</th>
                  <th scope="col" className={TH_END}>Montant</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(({ f, statut, reference, origine, points: gain }) => (
                  <tr key={f.id} onClick={() => router.push(`/admin/ventes/${f.id}`)} className="cursor-pointer hover:bg-slate-50 transition-colors">
                    <td className={`${TD} text-slate-600 whitespace-nowrap`}>{formatDate(f.created_at)}</td>
                    <td className={`${TD} font-semibold text-slate-900 whitespace-nowrap`}><Link href={`/admin/ventes/${f.id}`} onClick={e => e.stopPropagation()} className="hover:underline">{reference}</Link></td>
                    <td className={`${TD} text-slate-700`}>{origine}</td>
                    <td className={TD}><Tag {...statut} /></td>
                    <td className={`${TD} text-right font-semibold tabular-nums whitespace-nowrap ${f.points > 0 ? "text-emerald-700" : "text-slate-600"}`}>{gain}</td>
                    <td className={`${TD} text-right font-bold text-slate-900 tabular-nums whitespace-nowrap`}>{formatPrice(f.net)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ))}

      {onglet === "points" && (
        <div className="grid lg:grid-cols-[290px_minmax(0,1fr)] gap-3 items-start">
          <section className={`${CARD} p-5 text-sm`}>
            <p className="text-3xl font-bold text-emerald-800 tabular-nums">{points.solde.toLocaleString("fr-FR")} <span className="text-base">points</span></p>
            <p className="text-slate-600">{formatPrice(valeurPoints(Math.max(0, points.solde)))} de réduction</p>
            <dl className="mt-4 space-y-2">
              <div className="flex justify-between gap-3"><dt className="text-slate-600">Gagnés</dt><dd className="font-semibold tabular-nums">{points.gagnes.toLocaleString("fr-FR")}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-slate-600">Utilisés</dt><dd className="font-semibold tabular-nums">{points.utilises.toLocaleString("fr-FR")}</dd></div>
            </dl>
          </section>
          <section className={`${CARD} p-5`}><HistoriquePoints mouvements={mouvements} /></section>
        </div>
      )}

      {onglet === "produits" && (
        <section className={`${CARD} p-5 text-sm`}>
          {produits.length === 0 ? <p className="py-6 text-center text-slate-600">Aucun achat enregistré</p> : (
            <ul className="divide-y divide-slate-100">
              {produits.map(p => (
                <li key={p.nom} className="py-3 first:pt-0 last:pb-0 flex items-baseline justify-between gap-3">
                  <span className="min-w-0 break-words text-slate-700">{p.nom}</span>
                  <b className="shrink-0 font-semibold text-slate-900 tabular-nums">{p.quantite} acheté{p.quantite > 1 ? "s" : ""}</b>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {onglet === "coordonnees" && (
        <section className={`${CARD} p-5 text-sm`}>
          <dl className="space-y-2.5">
            {coordonnees.map(({ label, value }) => (
              <div key={label} className="flex items-baseline justify-between gap-4">
                <dt className="shrink-0 text-slate-600">{label}</dt>
                <dd className={`min-w-0 text-right break-words ${value ? "font-semibold text-slate-900" : "text-slate-600"}`}>{value || "Non renseigné"}</dd>
              </div>
            ))}
          </dl>
          {notes && (
            <div className="mt-4 pt-4 border-t border-slate-200">
              <p className="font-semibold text-slate-700">Note</p>
              <p className="mt-0.5 text-slate-700 whitespace-pre-line break-words">{notes}</p>
            </div>
          )}
        </section>
      )}

      {editing && <ClientFormModal client={client} onClose={() => setEditing(false)} onSaved={() => router.refresh()} />}
    </div>
  );
}
