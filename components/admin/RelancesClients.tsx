"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { ClientARelancer, RelancesClients as Relances, TypeRelance } from "@/lib/relances-clients";
import { formatAnniversaire, JOURS_INACTIF } from "@/lib/clients-regles";
import { formatPrice } from "@/lib/utils";
import { Chargement, Erreur, Flash } from "@/components/admin/Fenetre";
import MessageRelance from "@/components/admin/MessageRelance";
import PageHeader from "@/components/admin/PageHeader";
import TabBar from "@/components/admin/TabBar";
import { AMBER, GREEN, GREY, Tag } from "@/components/admin/VentesTable";
import { CARD, PRIMARY, SECONDARY, TD, TH, THEAD } from "@/components/admin/ui";

const PAGE = 20;
const TYPES: Record<TypeRelance, string> = { anniversaire: "Anniversaire", inactif: "Client inactif" };

const formatDay = (date: string | null) => (date ? date.split("-").reverse().join("/") : "—");
const achatsOf  = (c: ClientARelancer) => (c.achats > 0 ? `${c.achats} achat${c.achats > 1 ? "s" : ""}, ${formatPrice(c.total)}` : "Aucun achat");

/** "Mercredi 24 février" */
function jourOf(c: ClientARelancer) {
  if (c.dans === 0) return "Aujourd'hui";
  const jour = new Date(Date.now() + c.dans! * 86_400_000).toLocaleDateString("fr-FR", { weekday: "long", timeZone: "UTC" });
  return `${jour[0].toUpperCase()}${jour.slice(1)} ${formatAnniversaire(c.anniversaire!)}`;
}

const Vide = ({ children }: { children: React.ReactNode }) => <p className={`${CARD} py-16 px-6 text-center text-sm text-slate-600`}>{children}</p>;

export default function RelancesClients() {
  const [data,   setData]   = useState<Relances | null>(null);
  const [error,  setError]  = useState("");
  const [onglet, setOnglet] = useState<"anniversaires" | "inactifs" | "faites">("anniversaires");
  const [limite, setLimite] = useState(PAGE);
  const [choix,  setChoix]  = useState<{ client: ClientARelancer; type: TypeRelance } | null>(null);
  const [flash,  setFlash]  = useState("");

  const load = useCallback(async () => {
    setError("");
    const res = await fetch("/api/admin/relances-clients").catch(() => null);
    if (res?.ok) setData(await res.json());
    else setError("Les clients n'ont pas pu être chargés.");
  }, []);
  useEffect(() => { load(); }, [load]);

  function sent() {
    setChoix(null); load();
    setFlash("Client noté comme relancé ✓"); setTimeout(() => setFlash(""), 3500);
  }

  const preparer = (client: ClientARelancer, type: TypeRelance, className = "") => (
    <button type="button" aria-label={`Préparer le message pour ${client.nom}`} onClick={() => setChoix({ client, type })} className={`${PRIMARY} !h-10 whitespace-nowrap ${className}`}>Préparer le message</button>
  );
  const nom = (c: { id: number; nom: string }) => <Link href={`/admin/boutique-clients/${c.id}`} className="font-semibold text-slate-900 break-words hover:underline">{c.nom}</Link>;

  return (
    <div className="space-y-3.5 max-w-5xl">
      <Flash message={flash} />
      <PageHeader title="À relancer" />
      {error && <Erreur message={error} onRetry={load} />}
      {!data ? !error && <Chargement /> : (
        <>
          <TabBar active={onglet} onChange={key => setOnglet(key as typeof onglet)} tabs={[
            { key: "anniversaires", label: "Anniversaires", count: data.anniversaires.length },
            { key: "inactifs",      label: "Inactifs",      count: data.inactifs.length },
            { key: "faites",        label: "Déjà relancés", shortLabel: "Relancés", count: data.faites.length },
          ]} />

          {onglet === "anniversaires" && (data.anniversaires.length === 0 ? <Vide>Aucun anniversaire dans les 7 prochains jours. La date se renseigne dans la fiche du client.</Vide> : (
            <div className="grid lg:grid-cols-2 gap-2 sm:gap-3">
              {data.anniversaires.map(c => (
                <section key={c.id} className={`${CARD} min-w-0 p-4`}>
                  <div className="flex items-start justify-between gap-3 text-sm">{nom(c)}<Tag label={jourOf(c)} color={c.dans === 0 ? GREEN : GREY} /></div>
                  <p className="mt-1 mb-3.5 text-xs text-slate-600">{achatsOf(c)}</p>
                  {preparer(c, "anniversaire", "w-full")}
                </section>
              ))}
            </div>
          ))}

          {onglet === "inactifs" && (data.inactifs.length === 0 ? <Vide>Aucun client sans achat depuis plus de {JOURS_INACTIF} jours.</Vide> : (
            <>
              <div className="lg:hidden grid gap-2">
                {data.inactifs.slice(0, limite).map(c => (
                  <section key={c.id} className={`${CARD} min-w-0 p-3.5`}>
                    <div className="flex items-start justify-between gap-3 text-sm">{nom(c)}<Tag label={`${c.jours} jours`} color={AMBER} /></div>
                    <p className="mt-1 mb-3 text-xs text-slate-600">Dernier achat le {formatDay(c.dernier)}<br />{achatsOf(c)}</p>
                    {preparer(c, "inactif", "w-full")}
                  </section>
                ))}
              </div>
              <div className={`max-lg:hidden ${CARD} overflow-x-auto`}>
                <table className="w-full text-sm">
                  <thead className={THEAD}>
                    <tr>
                      <th scope="col" className={TH}>Client</th>
                      <th scope="col" className={TH}>Dernier achat</th>
                      <th scope="col" className={TH}>Sans achat depuis</th>
                      <th scope="col" className={TH}>Achats</th>
                      <th scope="col" className={TH}><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.inactifs.slice(0, limite).map(c => (
                      <tr key={c.id}>
                        <td className={TD}>{nom(c)}</td>
                        <td className={`${TD} text-slate-600 whitespace-nowrap`}>{formatDay(c.dernier)}</td>
                        <td className={TD}><Tag label={`${c.jours} jours`} color={AMBER} /></td>
                        <td className={`${TD} text-slate-700 tabular-nums`}>{achatsOf(c)}</td>
                        <td className={`${TD} text-right`}>{preparer(c, "inactif")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {data.inactifs.length > limite && <button type="button" onClick={() => setLimite(l => l + PAGE)} className={`${SECONDARY} w-full`}>Afficher plus</button>}
            </>
          ))}

          {onglet === "faites" && (data.faites.length === 0 ? <Vide>Aucun client relancé ces 30 derniers jours.</Vide> : (
            <ul className="grid gap-2">
              {data.faites.map(r => (
                <li key={r.id} className={`${CARD} p-3.5 flex items-center justify-between gap-3 text-sm`}>
                  <span className="min-w-0">{nom({ id: r.client_id, nom: r.nom })}<span className="block text-xs text-slate-600">Le {formatDay(r.date)}, par {r.par}</span></span>
                  <Tag label={TYPES[r.type]} color={GREY} />
                </li>
              ))}
            </ul>
          ))}
        </>
      )}
      {choix && <MessageRelance {...choix} onClose={() => setChoix(null)} onSent={sent} />}
    </div>
  );
}
