"use client";

import { useState } from "react";
import { Check, ChevronRight, Loader2 } from "lucide-react";
import type { CaisseId, CaisseResume, Remise } from "@/lib/caisses";
import { formatPrice } from "@/lib/utils";
import { quand, signed } from "@/components/admin/CaisseDetail";
import { jourLabel } from "@/components/admin/FinanceTable";
import { CARD, PRIMARY, SECONDARY } from "@/components/admin/ui";
import { AMBER, RED, Tag } from "@/components/admin/VentesTable";

const solde = (n: number) => formatPrice(n).replace("-", "− ");
const juste = (c: CaisseResume) => !c.derniere_cloture || Math.abs(c.derniere_cloture.ecart) < 0.01;

/** The week is over and its money is still in the till */
const enRetard = (c: CaisseResume) => !!c.rappel?.retard && c.rappel.montant > 0;

/** Handovers waiting for an answer, at the top of the finance page. */
export function RemisesEnAttente({ remises, onDone }: { remises: Remise[]; onDone: (message: string) => void }) {
  const [busy,  setBusy]  = useState<number | null>(null);
  const [error, setError] = useState<{ id: number; message: string } | null>(null);

  async function repondre(remise: Remise, recu: boolean) {
    if (busy !== null) return;
    setBusy(remise.id); setError(null);
    try {
      const res = await fetch(`/api/admin/finance/remises/${remise.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recu }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) onDone(recu ? "Argent reçu ✓" : "Remise marquée « Pas reçu »");
      else setError({ id: remise.id, message: data.error ?? "Réponse non enregistrée, réessayez." });
    } catch {
      setError({ id: remise.id, message: "Erreur réseau, réessayez." });
    }
    setBusy(null);
  }

  return remises.map(r => (
    <div key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3 rounded-[12px] bg-amber-100 text-amber-900 text-sm">
      <div className="flex-1 min-w-[200px]">
        <p className="font-bold">{r.staff_nom} remet {formatPrice(r.montant)}</p>
        <p className="break-words">{quand(r.created_at)}, vers la caisse principale{r.note && ` · ${r.note}`}</p>
        {error?.id === r.id && <p role="alert" className="font-semibold text-red-800">{error.message}</p>}
      </div>
      <div className="flex gap-3">
        <button type="button" disabled={busy !== null} onClick={() => repondre(r, true)} className={PRIMARY}>
          {busy === r.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Argent reçu
        </button>
        <button type="button" disabled={busy !== null} onClick={() => repondre(r, false)} className={`${SECONDARY} bg-white`}>Pas reçu</button>
      </div>
    </div>
  ));
}

function Ligne({ label, children }: { label: string; children: React.ReactNode }) {
  return <p className="flex items-center justify-between gap-3 text-sm text-slate-600">{label} <span className="font-semibold text-slate-900 tabular-nums whitespace-nowrap">{children}</span></p>;
}

function resumeCourt(c: CaisseResume): string {
  if (c.en_attente > 0) return "Remise en attente";
  if (enRetard(c)) return "Argent pas remis";
  if (!c.derniere_cloture) return "Jamais clôturée";
  const jour = jourLabel(c.derniere_cloture.created_at).toLowerCase();
  return juste(c) ? `Clôture ${jour}` : `Écart ${jour} : ${signed(c.derniere_cloture.ecart)}`;
}

/** Every till: one card each, a plain list on phones. */
export default function CaissesCartes({ caisses, onOpen }: { caisses: CaisseResume[]; onOpen: (id: CaisseId) => void }) {
  return (
    <>
      <ul className={`${CARD} sm:hidden px-4 divide-y divide-slate-100`}>
        {caisses.map(c => (
          <li key={c.id ?? "principale"}>
            <button type="button" onClick={() => onOpen(c.id)} className="w-full py-3 flex items-center justify-between gap-3 text-left">
              <span className="min-w-0">
                <span className="block font-bold text-slate-900 break-words">{c.nom}</span>
                <span className="block text-xs text-slate-600">{resumeCourt(c)}</span>
              </span>
              <span className="shrink-0 inline-flex items-center gap-1 font-bold text-slate-900 tabular-nums">{solde(c.solde)} <ChevronRight className="w-4 h-4" /></span>
            </button>
          </li>
        ))}
      </ul>

      <div className="max-sm:hidden grid grid-cols-2 lg:grid-cols-3 gap-3">
        {caisses.map(c => (
          <div key={c.id ?? "principale"} className={`${CARD} min-w-0 p-4 flex flex-col`}>
            <div className="min-h-6 flex items-start justify-between gap-2">
              <h2 className="min-w-0 font-bold text-slate-900 break-words">{c.nom}</h2>
              {c.en_attente > 0 ? <Tag label="Remise en attente" color={AMBER} /> : enRetard(c) && <Tag label="Argent pas remis" color={RED} />}
            </div>
            <p className="mt-1 mb-2.5 text-2xl font-bold text-slate-900 tabular-nums whitespace-nowrap">{solde(c.solde)}</p>
            <div className="mb-3.5 space-y-1">
              {c.id === null
                ? <Ligne label={c.remises_recues ? `Remises reçues ${/^\d/.test(jourLabel(c.remises_recues.jour)) ? "le " : ""}${jourLabel(c.remises_recues.jour).toLowerCase()}` : "Remises reçues"}>
                    {c.remises_recues ? formatPrice(c.remises_recues.montant) : "Aucune"}
                  </Ligne>
                : <Ligne label="Cette semaine">{signed(c.periode.ventes + c.periode.encaissements - c.periode.depenses + c.periode.transferts)}</Ligne>}
              <Ligne label="Dernière clôture">
                {!c.derniere_cloture ? "Jamais faite" : juste(c) ? quand(c.derniere_cloture.created_at)
                  : <span className="text-red-700">{jourLabel(c.derniere_cloture.created_at)}, {signed(c.derniere_cloture.ecart)}</span>}
              </Ligne>
            </div>
            <button type="button" onClick={() => onOpen(c.id)} className={`${SECONDARY} mt-auto w-full`}>Voir la caisse</button>
          </div>
        ))}
      </div>
    </>
  );
}
