"use client";

import { ArrowDown, ArrowUp, CheckCircle2, CircleAlert, Download, Sigma } from "lucide-react";
import { moment } from "@/lib/moment";
import { Erreur } from "@/components/admin/Fenetre";
import { typeMouvement } from "@/components/admin/MouvementsTable";
import PageHeader from "@/components/admin/PageHeader";
import { MOBILE_CARDS } from "@/components/admin/mobileCards";
import { Carte } from "@/components/admin/VentesStats";
import { AMBER, RED, Tag } from "@/components/admin/VentesTable";
import { EMPTY, ROW_CARDS, TABLE_BOX, TD, TH, TH_END, THEAD } from "@/components/admin/ui";

export interface Ecart {
  produit_id: number; nom_produit: string; reference: string | null;
  stock_actuel: number; stock_derniere_valeur: number; ecart: number;
  last_movement_type: string | null; last_movement_at: string | null;
}

export default function StockEcarts({ items, threshold }: { items: Ecart[] | null; threshold: number }) {
  const count = (test: (ecart: number) => boolean) => String((items ?? []).filter(i => test(i.ecart)).length);

  return (
    <div className="space-y-5">
      <PageHeader title="Écarts de stock" subtitle="Le stock actuel ne correspond pas au dernier mouvement"
        extra={<a href="/api/admin/stock/ecarts/export" className="h-10 px-4 inline-flex items-center gap-2 bg-slate-200/70 text-slate-700 text-sm font-semibold hover:bg-slate-200 transition-colors"><Download className="w-4 h-4" /> Exporter</a>} />

      {!items ? <Erreur message="Les écarts n'ont pas pu être chargés. Actualisez la page." /> : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
            <Carte title="Écarts" icon={Sigma} value={String(items.length)}>{null}</Carte>
            <Carte title="En trop" icon={ArrowUp} value={count(e => e > 0)}>{null}</Carte>
            <Carte title="En moins" icon={ArrowDown} value={count(e => e < 0)}>{null}</Carte>
            <Carte title={`${threshold} unités ou plus`} icon={CircleAlert} value={count(e => Math.abs(e) >= threshold)} color={items.some(i => Math.abs(i.ecart) >= threshold) ? "text-red-700" : undefined}>{null}</Carte>
          </div>

          {items.length === 0 ? (
            <div className={EMPTY}><CheckCircle2 className="w-10 h-10 opacity-30" /><p className="font-semibold">Aucun écart</p></div>
          ) : (
            <div className={TABLE_BOX}>
              <table className={`${MOBILE_CARDS} ${ROW_CARDS} w-full text-sm`}>
                <thead className={THEAD}>
                  <tr>
                    <th scope="col" className={TH}>Produit</th><th scope="col" className={TH_END}>Stock actuel</th><th scope="col" className={TH_END}>Stock attendu</th>
                    <th scope="col" className={TH_END}>Écart</th><th scope="col" className={TH}>Dernier mouvement</th>
                  </tr>
                </thead>
                <tbody className="lg:divide-y divide-slate-100">
                  {items.map(i => {
                    const when = i.last_movement_at && moment(i.last_movement_at);
                    return (
                      <tr key={i.produit_id} className="lg:hover:bg-slate-50 transition-colors">
                        <td data-primary className={TD}><p className="font-semibold text-slate-900 break-words leading-snug">{i.nom_produit}</p><p className="mt-0.5 text-[13px] text-slate-600">{i.reference}</p></td>
                        <td data-label="Stock actuel" className={`${TD} text-right text-base font-bold text-slate-900 tabular-nums`}>{i.stock_actuel}</td>
                        <td data-label="Stock attendu" className={`${TD} text-right text-slate-700 tabular-nums`}>{i.stock_derniere_valeur}</td>
                        <td data-label="Écart" className={`${TD} text-right tabular-nums`}><Tag label={`${i.ecart > 0 ? "+" : "−"} ${Math.abs(i.ecart)}`} color={Math.abs(i.ecart) >= threshold ? RED : AMBER} /></td>
                        <td data-label="Dernier mouvement" className={`${TD} text-slate-700`}><span>{i.last_movement_type ? typeMouvement(i.last_movement_type).label : "Aucun"}{when && <span className="text-slate-600"> · {when.jour} {when.heure}</span>}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
