"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import type { LigneCommission } from "@/lib/commissions";
import { sendJson } from "@/lib/send-json";
import { formatPrice } from "@/lib/utils";
import { Confirmation, type ConfirmationProps } from "@/components/admin/Fenetre";
import { moisEnLettres } from "@/components/admin/MoisNav";
import { PRIMARY } from "@/components/admin/ui";
import { AMBER, GREEN, GREY, Tag } from "@/components/admin/VentesTable";

const le = (date: string | null) => date ? new Date(date).toLocaleDateString("fr-FR") : "";

/** Commission of one person for a month: worked out, then validated, then paid. */
export default function EtatCommission({ ligne, mois, clos, admin, onDone }: {
  ligne: LigneCommission; mois: string; clos: boolean; admin: boolean; onDone: (message: string) => void;
}) {
  const [confirm, setConfirm] = useState<Omit<ConfirmationProps, "onClose" | "subtitle"> | null>(null);
  const { periode } = ligne;
  const { base, taux, montant } = periode ?? ligne;

  const ask = (title: string, message: string, actionLabel: string, done: string, send: () => ReturnType<typeof sendJson>, danger = false) => setConfirm({
    title, message, actionLabel, danger,
    onConfirm: async () => {
      const { error } = await send();
      if (error) return error;
      setConfirm(null); onDone(done);
      return null;
    },
  });
  const valider = () => ask("Valider la commission", `${formatPrice(montant)} pour ${moisEnLettres(mois)}. Le montant ne changera plus, même si une vente est modifiée.`, "Valider", "Commission validée ✓",
    () => sendJson("/api/admin/commissions/valider", "POST", { type: ligne.type, compte: ligne.compte, id: ligne.id, mois, montant }));
  const payer = () => ask("Marquer comme payée", `${formatPrice(montant)} pour ${moisEnLettres(mois)}. Rien n'est écrit dans Finance : si l'argent sort de la caisse, notez la dépense là-bas.`, "Marquer payée", "Commission payée ✓",
    () => sendJson(`/api/admin/commissions/${periode?.id}/payer`, "POST"));
  const annuler = () => ask("Annuler la validation", "La commission sera recalculée avec les ventes d'aujourd'hui.", "Annuler la validation", "Validation annulée ✓",
    () => sendJson(`/api/admin/commissions/${periode?.id}`, "DELETE"), true);

  return (
    <div className="mt-3 pt-3 border-t border-slate-200 text-sm">
      <div className="flex items-baseline justify-between gap-3">
        <p className="min-w-0 text-slate-700">Commission <b className="font-bold text-slate-900 tabular-nums whitespace-nowrap">{formatPrice(montant)}</b></p>
        {periode?.statut === "payee" ? <Tag label="Payée" color={GREEN} /> : periode ? <Tag label="À payer" color={AMBER} /> : <Tag label={clos ? "À valider" : "En cours"} color={GREY} />}
      </div>
      <p className="mt-0.5 text-[13px] text-slate-600 tabular-nums">{taux.toLocaleString("fr-FR")} % de {formatPrice(base)} payés</p>
      {periode?.statut === "payee" && <p className="text-[13px] text-slate-600">Payée le {le(periode.paye_le)}, notée par {periode.paye_par}</p>}
      {periode?.statut === "validee" && <p className="text-[13px] text-slate-600">Validée le {le(periode.valide_le)} par {periode.valide_par}</p>}
      {periode && ligne.montant !== periode.montant && (
        <p className="mt-1 text-[13px] text-amber-800">Des ventes ou des retours ont changé depuis : le calcul donne maintenant {formatPrice(ligne.montant)}.</p>
      )}
      {admin && !periode && clos && montant > 0 && <button type="button" onClick={valider} className={`${PRIMARY} mt-3 w-full`}><Check className="w-4 h-4" /> Valider</button>}
      {admin && periode?.statut === "validee" && (
        <>
          <button type="button" onClick={payer} className={`${PRIMARY} mt-3 w-full`}><Check className="w-4 h-4" /> Marquer payée</button>
          <button type="button" onClick={annuler} className="mt-1 w-full min-h-10 text-[13px] text-slate-600 underline underline-offset-2">Annuler la validation</button>
        </>
      )}
      {confirm && <Confirmation {...confirm} subtitle={ligne.nom} onClose={() => setConfirm(null)} />}
    </div>
  );
}
