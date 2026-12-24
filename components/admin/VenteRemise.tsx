"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Check, Loader2 } from "lucide-react";
import { INPUT, LABEL, PRIMARY } from "@/components/admin/ui";
import { useAdminSSE } from "@/components/admin/useAdminSSE";
import type { DemandeStatut } from "@/lib/remises";
import { pourcentRemise, REMISE_MAX_POURCENT } from "@/lib/ventes-regles";

export interface DemandeEnCours { id: number; reduction: number; catalogue: number; statut: DemandeStatut }

/** Same rule as the server: no more discount than agreed, on no smaller a sale. */
export const accordValable = (d: DemandeEnCours | null, reduction: number, catalogue: number): boolean =>
  !!d && d.statut === "acceptee" && reduction <= d.reduction && catalogue >= d.catalogue;

/** Discount above the limit: asks an administrator, then waits for the answer. */
export default function VenteRemise({ client, reduction, catalogue, motif, demande, onMotif, onDemande }: {
  client: string; reduction: number; catalogue: number; motif: string; demande: DemandeEnCours | null;
  onMotif: (motif: string) => void; onDemande: (d: DemandeEnCours | null) => void;
}) {
  const [sending, setSending] = useState(false);
  const [error,   setError]   = useState("");
  const { subscribe } = useAdminSSE();
  // An agreement also covers less discount; a refusal only closes the very same request
  const current = !demande ? null
    : demande.statut === "refusee" ? (reduction === demande.reduction && catalogue === demande.catalogue ? demande : null)
    : reduction <= demande.reduction && catalogue >= demande.catalogue ? demande : null;
  const waiting = current?.statut === "en_attente" ? current : null;

  useEffect(() => {
    if (!waiting) return;
    async function check() {
      const res = await fetch(`/api/admin/ventes/remises/${waiting!.id}`).catch(() => null);
      if (!res) return; // offline: asked again later
      if (res.status === 404) { onDemande(null); return; }
      if (!res.ok) return;
      const { statut } = await res.json();
      if (statut !== "en_attente") onDemande({ ...waiting!, statut });
    }
    const timer = setInterval(check, 10_000); // in case the live connection is down
    const unsubscribe = subscribe(e => { if (e.type === "remise") check(); });
    return () => { clearInterval(timer); unsubscribe(); };
  }, [waiting, subscribe, onDemande]);

  async function ask() {
    if (sending) return;
    if (!motif.trim()) { setError("Indiquez le motif de la remise."); return; }
    setSending(true); setError("");
    try {
      const res  = await fetch("/api/admin/ventes/remises", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_nom: client, sous_total: catalogue, remise: reduction, motif }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) onDemande({ id: data.id, reduction, catalogue, statut: "en_attente" });
      else setError(data.error ?? "Erreur serveur.");
    } catch {
      setError("Pas de connexion : la demande n'est pas partie.");
    }
    setSending(false);
  }

  if (accordValable(current, reduction, catalogue)) {
    return <p role="status" className="flex items-center gap-2 px-3 py-2.5 rounded-[10px] bg-emerald-100 text-emerald-800 text-sm font-semibold"><Check className="w-4 h-4 shrink-0" /> Remise acceptée par un responsable</p>;
  }
  return (
    <div className="p-3.5 rounded-[10px] bg-amber-100 text-amber-800 text-sm space-y-3">
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
        <p>
          <b className="block font-semibold">Remise de {pourcentRemise(reduction, catalogue).toLocaleString("fr-FR")} %, plafond {REMISE_MAX_POURCENT} %</b>
          {current?.statut === "refusee" ? "Refusée par un responsable. Baissez la remise." : "L'accord d'un responsable est nécessaire."}
        </p>
      </div>
      {waiting ? (
        <p role="status" className="flex items-center gap-2 font-semibold"><Loader2 className="w-4 h-4 animate-spin" /> En attente de la réponse…</p>
      ) : current?.statut !== "refusee" && (
        <>
          <div>
            <label htmlFor="remise-motif" className={LABEL}>Motif de la remise</label>
            <input id="remise-motif" type="text" maxLength={500} placeholder="Client fidèle" value={motif} onChange={e => { onMotif(e.target.value); setError(""); }} className={`${INPUT} !bg-white`} />
          </div>
          {error && <p role="alert" className="font-semibold text-red-800">{error}</p>}
          <button type="button" onClick={ask} disabled={sending} className={`${PRIMARY} w-full`}>
            {sending && <Loader2 className="w-4 h-4 animate-spin" />} Demander l&apos;accord
          </button>
        </>
      )}
    </div>
  );
}
