"use client";

import { useRouter } from "next/navigation";
import { ORIGINES, type Origine } from "@/lib/origines";
import { formatPrice } from "@/lib/utils";
import OrderStatusBadge from "./OrderStatusBadge";

interface OrderRow {
  id:             number;
  reference:      string;
  nom:            string;
  telephone:      string;
  zone_livraison: string;
  total:          number;
  status:         string;
  created_at:     string;
  origine?:       Origine;
}

export default function OrdersTableBody({ orders }: { orders: OrderRow[] }) {
  const router = useRouter();

  return (
    <tbody className="divide-y divide-slate-50">
      {orders.map(order => (
        <tr
          key={order.id}
          className="hover:bg-emerald-50/40 transition-colors cursor-pointer"
          onClick={() => router.push(`/admin/orders/${order.id}`)}
        >
          <td data-primary className="px-3 sm:px-5 py-3">
            <span className="font-mono text-xs text-emerald-700 font-semibold">
              {order.reference}
            </span>
          </td>
          <td data-label="Client" className="px-3 sm:px-4 py-3">
            <p className="font-semibold text-slate-900 text-xs sm:text-sm">{order.nom || "—"}</p>
            <p className="text-xs text-slate-400">{order.telephone}</p>
            {order.origine && order.origine !== "site" && <p className="text-xs font-semibold text-emerald-800">{ORIGINES[order.origine]}</p>}
          </td>
          <td data-label="Zone" className="px-3 py-3 text-slate-500 text-xs">
            {order.zone_livraison}
          </td>
          <td data-label="Total" className="px-3 sm:px-4 py-3 text-right">
            <span className="font-bold text-slate-900 text-xs sm:text-sm">{formatPrice(order.total)}</span>
          </td>
          <td data-label="Statut" className="px-3 sm:px-4 py-3 text-center" onClick={e => e.stopPropagation()}>
            <OrderStatusBadge orderId={order.id} status={order.status} />
          </td>
          <td data-label="Date" className="px-3 py-3 text-right text-xs text-slate-400">
            {new Date(order.created_at).toLocaleDateString("fr-FR")}
          </td>
        </tr>
      ))}
    </tbody>
  );
}
