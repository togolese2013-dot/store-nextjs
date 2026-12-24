import StockEcarts, { type Ecart } from "@/components/admin/StockEcarts";
import { getSetting } from "@/lib/admin-db";
import { apiGet } from "@/lib/api";

export const metadata = { title: "Écarts de stock" };

export default async function StockDriftPage() {
  const [items, setting] = await Promise.all([
    apiGet<{ items?: Ecart[] }>("/api/admin/stock/ecarts").then(r => r.items ?? []).catch(() => null),
    getSetting("stock_drift_alert_threshold").catch(() => null),
  ]);
  return <StockEcarts items={items} threshold={Number(setting || "5")} />;
}
