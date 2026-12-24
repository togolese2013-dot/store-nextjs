"use client";

import { useState } from "react";
import { Erreur } from "@/components/admin/Fenetre";
import Fenetre from "@/components/admin/Fenetre";
import { PRIMARY, SECONDARY } from "@/components/admin/ui";
import { formatPrice } from "@/lib/utils";
import type { Brouillon } from "@/lib/vente-brouillon";

export interface VenteEnAttente {
  id: number; vendeur: string; client_nom: string; articles: number; total: number; contenu: Brouillon; created_at: string;
}

function depuis(date: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(date).getTime()) / 60_000));
  if (minutes < 1)    return "à l'instant";
  if (minutes < 60)   return `il y a ${minutes} min`;
  if (minutes < 1440) return `il y a ${Math.round(minutes / 60)} h`;
  return `le ${new Date(date).toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}`;
}

/** Sales put aside, to resume or delete. */
export default function VentesEnAttente({ ventes, onResume, onChange, onClose }: {
  ventes: VenteEnAttente[]; onResume: (v: VenteEnAttente) => void; onChange: () => void; onClose: () => void;
}) {
  const [deleting, setDeleting] = useState<number | null>(null); // asks once more before deleting
  const [error,    setError]    = useState("");

  async function remove(id: number) {
    if (deleting !== id) { setDeleting(id); return; }
    const res = await fetch(`/api/admin/ventes/attente/${id}`, { method: "DELETE" }).catch(() => null);
    setDeleting(null);
    setError(res?.ok ? "" : "La vente n'a pas été supprimée. Réessayez.");
    if (res?.ok) onChange();
  }

  return (
    <Fenetre title="En attente" onClose={onClose}>
      <div className="space-y-4">
        {error && <Erreur message={error} />}
        {ventes.length === 0 && <p className="py-4 text-center text-sm text-slate-600">Aucune vente en attente.</p>}
        {ventes.length > 0 && (
          <ul className="space-y-2.5">
            {ventes.map(v => (
              <li key={v.id} className="p-3.5 rounded-[12px] ring-1 ring-slate-200 text-sm">
                <p className="flex items-baseline justify-between gap-3 font-semibold text-slate-900">
                  <span className="min-w-0 break-words">{v.client_nom || "Sans nom"}</span><span className="shrink-0 tabular-nums">{formatPrice(v.total)}</span>
                </p>
                <p className="mt-0.5 text-[13px] text-slate-600">{v.articles} article{v.articles > 1 ? "s" : ""}, {depuis(v.created_at)}, {v.vendeur}</p>
                <div className="mt-3 flex gap-2">
                  <button type="button" onClick={() => onResume(v)} className={`${PRIMARY} flex-1`}>Reprendre</button>
                  <button type="button" onClick={() => remove(v.id)} className={`${SECONDARY} ${deleting === v.id ? "!bg-red-100 !text-red-800" : ""}`}>
                    {deleting === v.id ? "Confirmer" : "Supprimer"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="text-[13px] text-slate-600">Le stock n&apos;est pas réservé. Il est vérifié à la reprise.</p>
      </div>
    </Fenetre>
  );
}
