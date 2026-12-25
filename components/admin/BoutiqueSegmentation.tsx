"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Segmentation } from "@/lib/clients-suivi";
import { PERIODES, SEGMENTS, type Periode, type Tri } from "@/lib/clients-regles";
import { formatPrice } from "@/lib/utils";
import { Chargement, Erreur } from "@/components/admin/Fenetre";
import PageHeader from "@/components/admin/PageHeader";
import SegmentTag from "@/components/admin/SegmentTag";
import TabBar from "@/components/admin/TabBar";
import { CARD, TD, TH, TH_END, THEAD } from "@/components/admin/ui";

const formatDay = (date: string | null) => (date ? date.split("-").reverse().join("/") : "—");

export default function BoutiqueSegmentation() {
  const router = useRouter();
  const [data,    setData]    = useState<Segmentation | null>(null);
  const [periode, setPeriode] = useState<Periode>("toujours");
  const [tri,     setTri]     = useState<Tri>("montant");
  const [error,   setError]   = useState("");
  const last = useRef(0);

  const load = useCallback(async () => {
    const current = ++last.current;
    setError("");
    const res = await fetch(`/api/admin/boutique-segmentation?periode=${periode}&tri=${tri}`).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (current !== last.current) return; // another period was chosen since
    if (res?.ok && body) setData(body);
    else setError(body?.error ?? "Les clients n'ont pas pu être chargés.");
  }, [periode, tri]);
  useEffect(() => { load(); }, [load]);

  const maximum = Math.max(1, ...(data?.segments.map(s => s.clients) ?? []));

  return (
    <div className="space-y-4 max-w-5xl">
      <PageHeader title="Segmentation" />
      {error && <Erreur message={error} onRetry={load} />}
      {!data ? !error && <Chargement /> : (
        <>
          <section className={`${CARD} p-4 sm:p-5`}>
            <h2 className="mb-2 text-sm font-bold text-slate-900">{data.total} client{data.total > 1 ? "s" : ""}, classé{data.total > 1 ? "s" : ""} automatiquement</h2>
            <ul className="text-sm">
              {data.segments.map(({ segment, clients }) => (
                <li key={segment} className="grid grid-cols-[120px_minmax(0,1fr)_34px] items-center gap-3 py-[7px]">
                  <span className="text-slate-700">{SEGMENTS[segment].pluriel}</span>
                  <span aria-hidden className="h-2.5 rounded-[5px] bg-slate-100 overflow-hidden"><span className="block h-full rounded-[5px] bg-emerald-800" style={{ width: `${(clients / maximum) * 100}%` }} /></span>
                  <b className="text-right font-bold text-slate-900 tabular-nums">{clients}</b>
                </li>
              ))}
            </ul>
          </section>

          <div className="flex items-center justify-between gap-3">
            <h2 className="font-bold text-slate-900">Meilleurs clients</h2>
            <select aria-label="Classer les clients" value={tri} onChange={e => setTri(e.target.value as Tri)}
              className="h-11 px-3 rounded-[10px] bg-slate-200/70 text-base sm:text-sm font-semibold text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
              <option value="montant">Par montant</option>
              <option value="achats">Par nombre d&apos;achats</option>
            </select>
          </div>
          <TabBar tabs={PERIODES.map(p => ({ key: p.key, label: p.label }))} active={periode} onChange={key => setPeriode(key as Periode)} />

          {data.classement.length === 0 ? <p className={`${CARD} py-16 text-center text-sm text-slate-600`}>Aucun achat sur cette période</p> : (
            <>
              <ol className="md:hidden grid gap-2">
                {data.classement.map((c, i) => (
                  <li key={c.id}>
                    <Link href={`/admin/boutique-clients/${c.id}`} className={`${CARD} block p-3.5 text-sm active:bg-slate-50`}>
                      <span className="flex items-start justify-between gap-2"><b className="min-w-0 font-semibold text-slate-900 break-words">{i + 1}. {c.nom}</b><SegmentTag segment={c.segment} /></span>
                      <span className="mt-1.5 flex items-baseline justify-between gap-3">
                        <span className="text-xs text-slate-600">{c.achats} achat{c.achats > 1 ? "s" : ""}, dernier le {formatDay(c.dernier)}</span>
                        <b className="font-bold text-slate-900 tabular-nums whitespace-nowrap">{formatPrice(c.total)}</b>
                      </span>
                    </Link>
                  </li>
                ))}
              </ol>
              <div className={`max-md:hidden ${CARD} overflow-x-auto`}>
                <table className="w-full text-sm">
                  <thead className={THEAD}>
                    <tr>
                      <th scope="col" className={TH}>Rang</th>
                      <th scope="col" className={TH}>Client</th>
                      <th scope="col" className={TH}>Segment</th>
                      <th scope="col" className={TH_END}>Achats</th>
                      <th scope="col" className={TH}>Dernier achat</th>
                      <th scope="col" className={TH_END}>Total acheté</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.classement.map((c, i) => (
                      <tr key={c.id} onClick={() => router.push(`/admin/boutique-clients/${c.id}`)} className="cursor-pointer hover:bg-slate-50 transition-colors">
                        <td className={`${TD} text-slate-600 tabular-nums`}>{i + 1}</td>
                        <td className={`${TD} font-semibold text-slate-900`}><Link href={`/admin/boutique-clients/${c.id}`} onClick={e => e.stopPropagation()} className="hover:underline">{c.nom}</Link></td>
                        <td className={TD}><SegmentTag segment={c.segment} /></td>
                        <td className={`${TD} text-right tabular-nums`}>{c.achats}</td>
                        <td className={`${TD} text-slate-600 whitespace-nowrap`}>{formatDay(c.dernier)}</td>
                        <td className={`${TD} text-right font-bold text-slate-900 tabular-nums whitespace-nowrap`}>{formatPrice(c.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
