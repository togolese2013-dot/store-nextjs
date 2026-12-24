import { moment } from "@/lib/moment";
import { MOBILE_CARDS } from "@/components/admin/mobileCards";
import { AMBER, GREEN, GREY, RED, Tag } from "@/components/admin/VentesTable";
import { ROW_CARDS, TABLE_BOX, TD, TH, TH_END, THEAD } from "@/components/admin/ui";

export interface StockMovement {
  id:          number;
  created_at:  string;
  nom_produit: string | null;
  type:        string;
  quantite:    number;
  stock_apres: number | null;
  reference:   string | null;
  note:        string | null;
  status?:     string | null;
}

const TYPE_MOUVEMENT: Record<string, { label: string; color: string }> = {
  entree:     { label: "Entrée",     color: GREEN },
  vente:      { label: "Vente",      color: GREY },
  retrait:    { label: "Sortie",     color: RED },
  sortie:     { label: "Sortie",     color: RED },
  ajustement: { label: "Ajustement", color: AMBER },
};
export const typeMouvement = (type: string) => TYPE_MOUVEMENT[type] ?? { label: type, color: GREY };

/** Adjustments hold a signed number of units, the other movements a plain one. */
export function quantiteMouvement(type: string, quantite: number) {
  const plus = type === "entree" || (type === "ajustement" && quantite >= 0);
  return { label: `${plus ? "+" : "−"} ${Math.abs(quantite)}`, color: plus ? "text-emerald-700" : "text-red-700" };
}

export default function MouvementsTable({ movements }: { movements: StockMovement[] }) {
  return (
    <div className={TABLE_BOX}>
      <table className={`${MOBILE_CARDS} ${ROW_CARDS} w-full text-sm`}>
        <thead className={THEAD}>
          <tr>
            <th scope="col" className={TH}>Date</th><th scope="col" className={TH}>Produit</th><th scope="col" className={TH}>Type</th>
            <th scope="col" className={TH_END}>Quantité</th><th scope="col" className={TH_END}>Stock après</th><th scope="col" className={TH}>Référence et note</th>
          </tr>
        </thead>
        <tbody className="lg:divide-y divide-slate-100">
          {movements.map(m => {
            const when = moment(m.created_at), q = quantiteMouvement(m.type, Number(m.quantite));
            const waiting = m.status === "pending", refused = m.status === "rejected";
            return (
              <tr key={m.id} className="lg:hover:bg-slate-50 transition-colors">
                <td data-label="Date" className={`${TD} whitespace-nowrap`}><span className="font-medium text-slate-900">{when.jour} <span className="font-normal text-slate-600">{when.heure}</span></span></td>
                <td data-primary className={`${TD} font-semibold text-slate-900 break-words`}>{m.nom_produit ?? "—"}</td>
                <td data-label="Type" className={TD}>
                  <span className="inline-flex flex-wrap gap-1 max-lg:justify-end">
                    <Tag {...typeMouvement(m.type)} />
                    {waiting && <Tag label="En attente" color={AMBER} />}{refused && <Tag label="Rejeté" color={RED} />}
                  </span>
                </td>
                <td data-label="Quantité" className={`${TD} text-right font-bold tabular-nums whitespace-nowrap ${refused ? "text-slate-500" : q.color}`}>{q.label}</td>
                <td data-label="Stock après" className={`${TD} text-right text-slate-700 tabular-nums`}>{waiting || refused ? "—" : m.stock_apres ?? "—"}</td>
                <td data-label="Référence" className={`${TD} text-slate-600`}><span className="break-words">{[m.reference, m.note].filter(Boolean).join(" · ") || "—"}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
