"use client";

import { Check, Plus, X } from "lucide-react";
import EcheancePicker from "@/components/admin/EcheancePicker";
import { choice, INPUT, LABEL } from "@/components/admin/ui";
import { MODES } from "@/components/admin/VentesTable";
import { formatPrice } from "@/lib/utils";
import type { PaiementSaisi, VenteForm } from "@/lib/vente-brouillon";
import { isModeVente, MODES_VENTE } from "@/lib/ventes-regles";

const STATUTS = [
  { value: "paye_total", label: "Payé" },
  { value: "acompte",    label: "Acompte" },
  { value: "non_paye",   label: "Non payé" },
] as const;

const CHOICE = "!px-2 !h-auto min-h-11 leading-tight";

/** Payment of a sale: in full, in part or later, with one mode or several. */
export default function VentePaiement({ form, total, reste, dette, onChange }: {
  form: VenteForm; total: number; reste: number; dette: number; onChange: (patch: Partial<VenteForm>) => void;
}) {
  const { statutPaiement: statut, paiements } = form;
  const mixte  = paiements.length > 1 && statut !== "non_paye";
  const libres = MODES_VENTE.filter(m => !paiements.some(p => p.mode === m));

  function setPaiement(index: number, patch: Partial<PaiementSaisi>) {
    const next = paiements.map((p, i) => (i === index ? { ...p, ...patch } : p));
    // Two modes for the whole sale: the second amount is what the first one leaves
    if (statut === "paye_total" && next.length === 2 && index === 0 && patch.montant !== undefined) {
      next[1].montant = String(Math.max(0, total - (Number(patch.montant) || 0)));
    }
    onChange({ paiements: next });
  }

  function addMode() {
    const saisi = paiements.reduce((s, p) => s + (Number(p.montant) || 0), 0);
    const left  = statut === "paye_total" && saisi > 0 && saisi < total ? String(total - saisi) : "";
    onChange({ paiements: [...paiements, { mode: libres[0], montant: left }] });
  }

  function removeMode(index: number) {
    onChange({ paiements: paiements.filter((_, i) => i !== index) });
  }

  return (
    <>
      <div role="group" aria-labelledby="vente-paiement">
        <p id="vente-paiement" className={LABEL}>Paiement</p>
        <div className="grid grid-cols-3 gap-2">
          {STATUTS.map(s => (
            <button key={s.value} type="button" aria-pressed={statut === s.value} onClick={() => onChange({ statutPaiement: s.value })}
              className={`${choice(statut === s.value)} ${CHOICE}`}>{s.label}</button>
          ))}
        </div>
      </div>

      {mixte ? (
        <div role="group" aria-label="Moyens de paiement" className="space-y-2">
          {paiements.map((p, i) => (
            <div key={i} className="flex items-center gap-2">
              <select aria-label={`Moyen de paiement ${i + 1}`} value={p.mode} onChange={e => { if (isModeVente(e.target.value)) setPaiement(i, { mode: e.target.value }); }}
                className={`${INPUT} min-w-0 flex-1 font-semibold !px-2.5`}>
                {[p.mode, ...libres].map(m => <option key={m} value={m}>{MODES[m]}</option>)}
              </select>
              <input type="number" inputMode="numeric" min={1} aria-label={`Montant en ${MODES[p.mode]}`} placeholder="0" value={p.montant}
                onChange={e => setPaiement(i, { montant: e.target.value })}
                className={`${INPUT} !w-28 text-right font-semibold tabular-nums`} />
              <button type="button" aria-label={`Retirer ${MODES[p.mode]}`} title="Retirer" onClick={() => removeMode(i)}
                className="w-9 h-11 -mr-2 shrink-0 inline-flex items-center justify-center rounded-[10px] text-slate-600 hover:bg-slate-200/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"><X className="w-4 h-4" /></button>
            </div>
          ))}
        </div>
      ) : (
        <div role="group" aria-labelledby="vente-mode">
          <p id="vente-mode" className={LABEL}>{statut === "non_paye" ? "Mode de paiement prévu" : "Mode de paiement"}</p>
          <div className="grid grid-cols-2 gap-2">
            {MODES_VENTE.map(mode => (
              <button key={mode} type="button" aria-pressed={paiements[0].mode === mode} onClick={() => onChange({ paiements: [{ ...paiements[0], mode }] })}
                className={`${choice(paiements[0].mode === mode)} ${CHOICE}`}>
                {paiements[0].mode === mode && <Check className="w-4 h-4 shrink-0" />}{MODES[mode]}
              </button>
            ))}
          </div>
        </div>
      )}

      {statut === "acompte" && !mixte && (
        <div>
          <label htmlFor="vente-acompte" className={LABEL}>Acompte reçu (FCFA)</label>
          <input id="vente-acompte" type="number" inputMode="numeric" min={1} max={total} placeholder="0" value={paiements[0].montant}
            onChange={e => setPaiement(0, { montant: e.target.value })} className={`${INPUT} font-semibold tabular-nums`} />
        </div>
      )}

      {statut !== "non_paye" && libres.length > 0 && (
        <button type="button" onClick={addMode}
          className="-my-1 min-h-10 inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-800 hover:underline rounded-[10px] focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
          <Plus className="w-4 h-4" /> Ajouter un moyen
        </button>
      )}

      {mixte && statut === "paye_total" && (
        <p className={`flex justify-between gap-3 px-3 py-2.5 rounded-[10px] text-sm tabular-nums ${Math.abs(reste) < 0.01 ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
          {reste < 0 ? "En trop" : "Reste à répartir"} <b className="font-semibold">{formatPrice(Math.abs(reste))}</b>
        </p>
      )}

      {/* Credit sale: deposit or unpaid */}
      {statut !== "paye_total" && (
        <div className="space-y-4">
          <div role="group" aria-labelledby="vente-echeance">
            <p id="vente-echeance" className={LABEL}>Échéance du solde</p>
            <EcheancePicker value={form.dateEcheance} onChange={date => onChange({ dateEcheance: date })} />
          </div>
          <dl className="px-3 py-2.5 space-y-1.5 rounded-[10px] bg-amber-100 text-amber-800 text-sm tabular-nums [&>div]:flex [&>div]:justify-between [&>div]:gap-3 [&_dd]:font-semibold">
            <div><dt>Reste à payer</dt><dd>{formatPrice(Math.max(0, reste))}</dd></div>
            {dette > 0 && <div><dt>Dette après cette vente</dt><dd>{formatPrice(dette + Math.max(0, reste))}</dd></div>}
          </dl>
        </div>
      )}
    </>
  );
}
