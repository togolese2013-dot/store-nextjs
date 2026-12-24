import StockSuivi from "@/components/admin/StockSuivi";
import { getSetting } from "@/lib/admin-db";
import { apiGet } from "@/lib/api";

export const metadata = { title: "Suivi de stock" };

export default async function StockPage() {
  const [pending, drifts, setting] = await Promise.all([
    apiGet<{ items?: unknown[] }>("/api/admin/stock/pending").then(r => r.items ?? []).catch(() => null),
    apiGet<{ items?: { ecart: number }[] }>("/api/admin/stock/ecarts").then(r => r.items ?? []).catch(() => null),
    getSetting("stock_drift_alert_threshold").catch(() => null),
  ]);
  const threshold = Number(setting || "5");
  return (
    <StockSuivi pending={pending && pending.length} drifts={drifts && drifts.length} threshold={threshold}
      critical={(drifts ?? []).filter(d => Math.abs(Number(d.ecart)) >= threshold).length} />
  );
}
