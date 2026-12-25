"use client";

import { useState } from "react";
import type { BoutiqueClient } from "@/lib/admin-db";
import { isAnniversaire, joursDuMois, MOIS } from "@/lib/clients-regles";
import Fenetre, { Boutons, Erreur } from "@/components/admin/Fenetre";
import { AREA, INPUT, LABEL, choice } from "@/components/admin/ui";

const TYPES = [
  { value: "particulier",   label: "Particulier" },
  { value: "professionnel", label: "Professionnel" },
] as const;

interface Props {
  client:  Partial<BoutiqueClient> | null;
  onClose: () => void;
  onSaved: () => void;
}

export default function ClientFormModal({ client, onClose, onSaved }: Props) {
  const isEdit = !!client?.id;
  const [form, setForm] = useState({
    nom:          client?.nom ?? "",
    telephone:    client?.telephone ?? "",
    email:        client?.email ?? "",
    localisation: client?.localisation ?? "",
    type_client:  client?.type_client ?? "particulier",
    // Edit the manual balance only; the displayed solde also includes unpaid invoices.
    solde:        client?.solde_manuel ?? 0,
    notes:        client?.notes ?? "",
  });
  const [moisDepart, jourDepart] = (client?.anniversaire ?? "-").split("-");
  const [jour, setJour] = useState(jourDepart);
  const [mois, setMois] = useState(moisDepart);
  const [saving, setSaving] = useState(false);
  const [error,  setError]  = useState("");
  const update = (patch: Partial<typeof form>) => setForm(f => ({ ...f, ...patch }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (!form.nom.trim()) { setError("Le nom est requis."); return; }
    if (!isEdit && !form.telephone.trim()) { setError("Le téléphone est requis."); return; }
    const anniversaire = jour || mois ? `${mois}-${jour}` : "";
    if (anniversaire && !isAnniversaire(anniversaire)) { setError("Choisissez le jour et le mois de l'anniversaire."); return; }
    setSaving(true);
    setError("");
    try {
      const res = await fetch(isEdit ? `/api/admin/boutique-clients/${client!.id}` : "/api/admin/boutique-clients", {
        method: isEdit ? "PATCH" : "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, anniversaire }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? "Le client n'a pas été enregistré.");
        setSaving(false);
        return;
      }
    } catch {
      setError("Erreur réseau : vérifiez la liste avant de recommencer.");
      setSaving(false);
      return;
    }
    onSaved();
    onClose();
  }

  return (
    <Fenetre title={isEdit ? "Modifier le client" : "Ajouter un client"} subtitle={isEdit ? client?.nom : undefined} busy={saving} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <label className={LABEL}>
          Nom
          <input value={form.nom} onChange={e => update({ nom: e.target.value })} placeholder="Nom du client" className={`${INPUT} mt-1.5 font-normal`} />
        </label>
        <label className={LABEL}>
          Téléphone
          <input type="tel" value={form.telephone} onChange={e => update({ telephone: e.target.value })} placeholder="Ex : 90123456" className={`${INPUT} mt-1.5 font-normal`} />
        </label>
        <label className={LABEL}>
          Email
          <input type="email" value={form.email} onChange={e => update({ email: e.target.value })} placeholder="Facultatif" className={`${INPUT} mt-1.5 font-normal`} />
        </label>
        <label className={LABEL}>
          Localisation
          <input value={form.localisation} onChange={e => update({ localisation: e.target.value })} placeholder="Quartier, ville" className={`${INPUT} mt-1.5 font-normal`} />
        </label>
        <fieldset>
          <legend className={LABEL}>Anniversaire</legend>
          <div className="grid grid-cols-2 gap-2">
            <select aria-label="Jour de l'anniversaire" value={jour} onChange={e => setJour(e.target.value)} className={INPUT}>
              <option value="">Jour</option>
              {Array.from({ length: mois ? joursDuMois(Number(mois)) : 31 }, (_, i) => String(i + 1).padStart(2, "0")).map(d => <option key={d} value={d}>{Number(d)}</option>)}
            </select>
            <select aria-label="Mois de l'anniversaire" value={mois} onChange={e => { setMois(e.target.value); if (e.target.value && Number(jour) > joursDuMois(Number(e.target.value))) setJour(""); }} className={INPUT}>
              <option value="">Mois</option>
              {MOIS.map((nom, i) => <option key={nom} value={String(i + 1).padStart(2, "0")}>{nom}</option>)}
            </select>
          </div>
        </fieldset>
        <div>
          <p className={LABEL}>Type</p>
          <div className="grid grid-cols-2 gap-2">
            {TYPES.map(t => (
              <button key={t.value} type="button" aria-pressed={form.type_client === t.value} onClick={() => update({ type_client: t.value })} className={choice(form.type_client === t.value)}>
                {t.label}
              </button>
            ))}
          </div>
        </div>
        <label className={LABEL}>
          Solde (FCFA)
          <input type="number" step="1" value={form.solde} onChange={e => update({ solde: Number(e.target.value) })} className={`${INPUT} mt-1.5 font-normal`} />
          <span className="block mt-1.5 text-xs font-normal text-slate-600">Positif : en avance. Négatif : débiteur. Les factures impayées sont déduites automatiquement.</span>
        </label>
        <label className={LABEL}>
          Note
          <textarea rows={2} value={form.notes} onChange={e => update({ notes: e.target.value })} placeholder="Facultatif" className={`${AREA} mt-1.5 font-normal`} />
        </label>
        {error && <Erreur message={error} />}
        <Boutons label={isEdit ? "Enregistrer" : "Ajouter"} saving={saving} onClose={onClose} />
      </form>
    </Fenetre>
  );
}
