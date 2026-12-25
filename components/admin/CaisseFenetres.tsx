"use client";

import { useState } from "react";
import type { CaisseResume } from "@/lib/caisses";
import { formatPrice } from "@/lib/utils";
import Fenetre, { Boutons, Erreur } from "@/components/admin/Fenetre";
import { AREA, INPUT, LABEL } from "@/components/admin/ui";

interface Props {
  caisse:  CaisseResume;
  onClose: () => void;
  onSaved: (message: string) => void;
  /** The till moved meanwhile: reload its balance, keep what was typed */
  onStale: () => void;
}

const amount = (value: string) => (value.trim() ? Number(value) : null);

async function post(url: string, body: object): Promise<{ error: string | null; stale: boolean }> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (res.ok) return { error: null, stale: false };
    const data = await res.json().catch(() => ({}));
    return { error: data.error ?? "L'opération n'a pas été enregistrée.", stale: res.status === 409 };
  } catch {
    return { error: "Erreur réseau : vérifiez la liste avant de recommencer.", stale: false };
  }
}

const Ligne = ({ label, value }: { label: string; value: number }) => (
  <p className="flex items-center justify-between gap-3 text-sm text-slate-600">
    {label} <strong className="text-slate-900 tabular-nums whitespace-nowrap">{formatPrice(value)}</strong>
  </p>
);

/** Seller: announces the cash given to the main till. */
export function RemiseModal({ caisse, onClose, onSaved, onStale }: Props) {
  const [montant, setMontant] = useState("");
  const [note,    setNote]    = useState("");
  const [saving,  setSaving]  = useState(false);
  const [error,   setError]   = useState("");

  const dispo  = caisse.solde - caisse.en_attente;
  const valeur = amount(montant);
  const valide = valeur !== null && valeur > 0 && valeur <= dispo;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving || !valide) return;
    setSaving(true); setError("");
    const result = await post("/api/admin/finance/remises", { montant: valeur, note: note.trim() });
    if (!result.error) { onSaved("Remise envoyée ✓"); return; }
    setError(result.error); setSaving(false);
    if (result.stale) onStale();
  }

  return (
    <Fenetre title="Remettre l'argent" busy={saving} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Ligne label="Dans ma caisse" value={caisse.solde} />
        {caisse.en_attente > 0 && <Ligne label="Déjà remis, en attente" value={caisse.en_attente} />}
        <label className={LABEL}>
          Montant remis
          <input type="number" inputMode="numeric" min={1} step="any" required autoFocus value={montant} onChange={e => setMontant(e.target.value)} className={`${INPUT} mt-1.5 font-normal`} />
        </label>
        <div>
          <p className={LABEL}>Remis à</p>
          <p className={`${INPUT} flex items-center`}>Caisse principale</p>
        </div>
        <label className={LABEL}>
          Note
          <input type="text" maxLength={500} placeholder="Facultatif" value={note} onChange={e => setNote(e.target.value)} className={`${INPUT} mt-1.5 font-normal`} />
        </label>
        {valeur !== null && valeur > dispo
          ? <p role="alert" className="px-4 py-3 rounded-[10px] bg-red-100 text-red-800 text-sm">Vous pouvez remettre {formatPrice(Math.max(0, dispo))} au plus.</p>
          : valide && <p className="px-4 py-3 rounded-[10px] bg-emerald-100 text-emerald-900 text-sm">Il restera <strong>{formatPrice(dispo - valeur)}</strong> dans votre caisse{caisse.en_attente > 0 && ", une fois tout confirmé"}.</p>}
        {error && <Erreur message={error} />}
        <Boutons label={valide ? `Remettre ${formatPrice(valeur).replace("FCFA", "F")}` : "Remettre"} saving={saving} disabled={!valide} closeLabel="Annuler" onClose={onClose} />
      </form>
    </Fenetre>
  );
}

/** Seller: counts the cash of the till. */
export function ComptageModal({ caisse, onClose, onSaved, onStale }: Props) {
  const [compte, setCompte] = useState("");
  const [motif,  setMotif]  = useState("");
  const [saving, setSaving] = useState(false);
  const [error,  setError]  = useState("");

  const valeur = amount(compte);
  const ecart  = valeur === null ? 0 : valeur - caisse.solde;
  const faux   = Math.abs(ecart) >= 0.01;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving || valeur === null) return;
    if (faux && !motif.trim()) { setError("Indiquez le motif de l'écart."); return; }
    setSaving(true); setError("");
    const result = await post("/api/admin/finance/clotures", {
      attendu: { especes: caisse.solde }, compte: { especes: valeur }, motif: motif.trim(),
    });
    if (!result.error) { onSaved("Clôture enregistrée ✓"); return; }
    setError(result.error); setSaving(false);
    if (result.stale) onStale();
  }

  return (
    <Fenetre title="Compter ma caisse" busy={saving} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Ligne label="Attendu en espèces" value={caisse.solde} />
        <label className={LABEL}>
          Montant compté
          <input type="number" inputMode="numeric" min={0} step="any" required autoFocus value={compte} onChange={e => setCompte(e.target.value)} className={`${INPUT} mt-1.5 font-normal`} />
        </label>
        {valeur !== null && (
          <p role="status" className={`flex items-center justify-between gap-3 px-4 py-3 rounded-[10px] text-sm ${faux ? "bg-red-100 text-red-800" : "bg-emerald-100 text-emerald-900"}`}>
            {faux ? <>{ecart < 0 ? "Il manque" : "Il y a en trop"} <strong className="tabular-nums whitespace-nowrap">{formatPrice(Math.abs(ecart))}</strong></> : "Le compte est juste."}
          </p>
        )}
        <label className={LABEL}>
          Motif {faux ? "(obligatoire)" : <span className="font-normal text-slate-500">(facultatif)</span>}
          <textarea rows={2} maxLength={500} value={motif} onChange={e => setMotif(e.target.value)} className={`${AREA} mt-1.5 block font-normal`} />
        </label>
        <p className="text-xs text-slate-500">
          {caisse.en_attente > 0 && `Les ${formatPrice(caisse.en_attente)} en attente comptent encore dans votre caisse. `}
          Seules les espèces sont à compter. Une clôture ne peut plus être modifiée.
        </p>
        {error && <Erreur message={error} />}
        <Boutons label="Enregistrer" saving={saving} disabled={valeur === null} closeLabel="Annuler" onClose={onClose} />
      </form>
    </Fenetre>
  );
}
