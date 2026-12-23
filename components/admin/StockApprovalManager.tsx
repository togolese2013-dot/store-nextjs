"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Clock3, XCircle } from "lucide-react";
import { MOBILE_CARDS } from "./mobileCards";

type PendingItem = {
  id: number;
  produit_id: number;
  nom_produit: string | null;
  type: string;
  quantite: number;
  reference: string | null;
  note: string | null;
  user_id: number | null;
  created_at: string;
};

const formatDate = (value?: string | null) => {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

export default function StockApprovalManager() {
  const [items, setItems] = useState<PendingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [processingId, setProcessingId] = useState<number | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/stock/pending", { credentials: "include" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Erreur chargement");
      setItems(data.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur chargement");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function act(id: number, decision: "approve" | "reject") {
    setProcessingId(id);
    setError(null);
    try {
      const res = await fetch(`/api/admin/stock/pending/${id}/approve`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Erreur validation");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur validation");
    } finally {
      setProcessingId(null);
    }
  }

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
      {error && (
        <div className="border-b border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
      )}

      <div className="overflow-x-auto">
        <table className={`${MOBILE_CARDS} min-w-full text-sm`}>
          <thead className="bg-slate-50 text-left text-slate-600 uppercase tracking-wider text-[11px]">
            <tr>
              <th className="px-4 py-3">Produit</th>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Quantité</th>
              <th className="px-4 py-3">Référence</th>
              <th className="px-4 py-3">Demandeur</th>
              <th className="px-4 py-3">Date</th>
              <th className="px-4 py-3">Action</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-slate-500">Chargement…</td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                  <div className="flex flex-col items-center gap-2">
                    <Clock3 className="w-8 h-8 text-slate-300" />
                    <span>Aucune demande en attente.</span>
                  </div>
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr key={item.id} className="border-t border-slate-200 align-top">
                  <td data-primary className="px-4 py-3">
                    <div className="font-semibold text-slate-800">{item.nom_produit ?? "Produit"}</div>
                    <div className="text-xs text-slate-500">ID {item.produit_id}</div>
                  </td>
                  <td data-label="Type" className="px-4 py-3">
                    <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                      {item.type}
                    </span>
                  </td>
                  <td data-label="Quantité" className="px-4 py-3 font-bold text-slate-900">{item.quantite}</td>
                  <td data-label="Référence" className="px-4 py-3 text-slate-600">{item.reference ?? "—"}</td>
                  <td data-label="Demandeur" className="px-4 py-3 text-slate-600">{item.user_id ?? "—"}</td>
                  <td data-label="Date" className="px-4 py-3 text-slate-600">{formatDate(item.created_at)}</td>
                  <td data-actions className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => act(item.id, "approve")}
                        disabled={processingId === item.id}
                        className="inline-flex items-center gap-1 rounded-xl bg-emerald-700 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-600 disabled:opacity-60"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Approuver
                      </button>
                      <button
                        type="button"
                        onClick={() => act(item.id, "reject")}
                        disabled={processingId === item.id}
                        className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-60"
                      >
                        <XCircle className="w-3.5 h-3.5" /> Rejeter
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
