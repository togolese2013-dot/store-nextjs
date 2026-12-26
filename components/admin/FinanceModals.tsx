"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Check, Loader2, X } from "lucide-react";
import type { FinanceEntry } from "@/lib/admin-db";
import { CATEGORIES_DEPENSE } from "@/lib/finance-categories";
import { formatPrice } from "@/lib/utils";
import { FIELD, Select } from "@/components/admin/FilterBar";
import { COMPTES } from "@/components/admin/FinanceTable";

const LABEL = "block mb-1.5 text-sm font-semibold text-slate-700";
const INPUT = `${FIELD} w-full max-sm:text-base`;

const today = () => new Date().toISOString().slice(0, 10); // Lomé is on UTC all year

/** Sends the entry; returns the error to show, or null once saved. */
async function send(url: string, method: string, body?: object): Promise<string | null> {
  try {
    const res = await fetch(url, { method, ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
    if (res.ok) return null;
    const data = await res.json().catch(() => ({}));
    return data.error ?? "L'opération n'a pas été enregistrée.";
  } catch {
    return "Erreur réseau : vérifiez la liste avant de recommencer.";
  }
}

function Fenetre({ title, submitLabel, danger, onSubmit, onClose, children }: {
  title:       string;
  submitLabel: string;
  danger?:     boolean;
  onSubmit:    () => Promise<string | null>; // error to show, null when done
  onClose:     () => void;
  children:    React.ReactNode;
}) {
  const [saving, setSaving] = useState(false);
  const [error,  setError]  = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !saving) onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [saving, onClose]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true); setError("");
    const message = await onSubmit();
    if (message) { setError(message); setSaving(false); }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-900/50" onClick={() => { if (!saving) onClose(); }} />
      <form onSubmit={submit} role="dialog" aria-modal="true" aria-labelledby="finance-fenetre"
        className="relative bg-white rounded-[12px] shadow-xl w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <div className="flex items-center justify-between gap-3 px-5 pt-4">
          <h2 id="finance-fenetre" className="text-lg font-bold text-slate-900">{title}</h2>
          <button type="button" aria-label="Fermer" onClick={onClose} disabled={saving} className="w-9 h-9 -mr-2 inline-flex items-center justify-center rounded-[10px] text-slate-500 hover:bg-slate-200/70"><X className="w-5 h-5" /></button>
        </div>
        <div className="px-5 py-4 space-y-4">
          {children}
          {error && <p role="alert" className="flex items-center gap-2 px-4 py-3 bg-red-100 rounded-[10px] text-red-800 text-sm"><AlertTriangle className="w-4 h-4 shrink-0" /> {error}</p>}
        </div>
        <div className="flex gap-2 px-5 pb-5">
          <button type="submit" disabled={saving}
            className={`flex-1 h-11 inline-flex items-center justify-center gap-2 rounded-[10px] text-white text-sm font-bold disabled:opacity-50 transition-colors ${danger ? "bg-red-700 hover:bg-red-600" : "bg-emerald-800 hover:bg-emerald-700"}`}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : !danger && <Check className="w-4 h-4" />} {submitLabel}
          </button>
          <button type="button" onClick={onClose} disabled={saving} className="h-11 px-5 rounded-[10px] bg-slate-200/70 hover:bg-slate-200 text-sm font-semibold text-slate-700 transition-colors">Annuler</button>
        </div>
      </form>
    </div>
  );
}

function Montant({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className={LABEL}>
      Montant (FCFA)
      <input type="number" inputMode="numeric" min="1" step="any" required autoFocus placeholder="0" value={value} onChange={e => onChange(e.target.value)} className={`${INPUT} mt-1.5 font-normal`} />
    </label>
  );
}

/** `vendeurs`: tills offered after the accounts, as `caisse-<id>` */
function Compte({ label, value, onChange, vendeurs = [] }: { label: string; value: string; onChange: (v: string) => void; vendeurs?: Vendeur[] }) {
  return (
    <label className={LABEL}>
      {label}
      <Select value={value} onChange={e => onChange(e.target.value)} className="mt-1.5 w-full">
        {Object.entries(COMPTES).map(([mode, name]) => <option key={mode} value={mode}>{name}</option>)}
        {vendeurs.map(v => <option key={v.id} value={`caisse-${v.id}`}>Caisse de {v.nom}</option>)}
      </Select>
    </label>
  );
}

interface Vendeur { id: number; nom: string }

/** What each account holds, by mode. Left out: not shown. */
type Disponibles = Record<string, number>;

function Disponible({ compte, disponibles }: { compte: string; disponibles?: Disponibles }) {
  const montant = disponibles?.[compte];
  if (montant === undefined) return null;
  return <p className="text-sm text-slate-600">Disponible{compte === "especes" ? " dans votre caisse" : ""} : <strong className="text-slate-900 tabular-nums whitespace-nowrap">{formatPrice(montant).replace("-", "− ")}</strong></p>;
}
interface WindowProps { onClose: () => void; onSaved: (message: string) => void }

export function EcritureModal({ initialType, entry, caisseSeule = false, compteInitial = "especes", disponibles, onClose, onSaved }: WindowProps & {
  initialType:  "depense" | "rentree";
  entry?:       FinanceEntry;
  /** Seller: expenses only, paid in cash from their own till or from an account of the shop */
  caisseSeule?: boolean;
  compteInitial?: string;
  disponibles?: Disponibles;
}) {
  const [type,        setType]        = useState(initialType);
  const [montant,     setMontant]     = useState(entry ? String(entry.montant) : "");
  const [categorie,   setCategorie]   = useState(entry?.categorie ?? "");
  const [compte,      setCompte]      = useState<string>(entry?.mode_paiement === "tmoney" ? "mix_by_yas" : entry?.mode_paiement ?? compteInitial);
  const [description, setDescription] = useState(entry?.description ?? "");
  const isDepense = type === "depense";

  async function save() {
    const body = {
      mode_paiement: compte, description, montant: Number(montant),
      ...(isDepense && { categorie: categorie || null }),
      // A correction keeps the original day, otherwise the totals of both days would change
      ...(!entry && { type, date_entree: today() }),
    };
    const error = entry ? await send(`/api/admin/finance/${entry.id}`, "PATCH", body) : await send("/api/admin/finance", "POST", body);
    if (!error) onSaved(entry ? "Écriture modifiée ✓" : isDepense ? "Dépense enregistrée ✓" : "Rentrée enregistrée ✓");
    return error;
  }

  return (
    <Fenetre title={caisseSeule ? "Nouvelle dépense" : !entry ? "Nouvelle écriture" : isDepense ? "Modifier la dépense" : "Modifier la rentrée"} submitLabel="Enregistrer" onSubmit={save} onClose={onClose}>
      {!entry && !caisseSeule && (
        <div role="group" aria-label="Type d'écriture" className="h-11 p-1 grid grid-cols-2 rounded-[10px] bg-slate-200/70 text-sm">
          {([["depense", "Dépense"], ["rentree", "Rentrée"]] as const).map(([value, name]) => (
            <button key={value} type="button" aria-pressed={type === value} onClick={() => setType(value)}
              className={`rounded-[8px] font-semibold transition-colors ${type === value ? `bg-white shadow-sm ${value === "depense" ? "text-red-700" : "text-emerald-800"}` : "text-slate-600 hover:text-slate-900"}`}>{name}</button>
          ))}
        </div>
      )}
      <Montant value={montant} onChange={setMontant} />
      {isDepense && (
        <label className={LABEL}>
          Catégorie
          {/* An older expense may stay without one */}
          <Select required={!entry} value={categorie} onChange={e => setCategorie(e.target.value)} className="mt-1.5 w-full">
            <option value="">{entry ? "À classer" : "Choisir…"}</option>
            {CATEGORIES_DEPENSE.map(c => <option key={c} value={c}>{c}</option>)}
          </Select>
        </label>
      )}
      <div>
        <Compte label={caisseSeule ? "Payée avec" : "Compte"} value={compte} onChange={setCompte} />
        <Disponible compte={compte} disponibles={disponibles} />
        {caisseSeule && <p className="text-xs text-slate-600">{compte === "especes" ? "L'argent sort de votre caisse." : "L'argent sort du compte de la boutique. Vos espèces ne bougent pas."}</p>}
      </div>
      <label className={LABEL}>
        Description
        <textarea rows={2} maxLength={1000} value={description} onChange={e => setDescription(e.target.value)}
          className="mt-1.5 block w-full px-3.5 py-2.5 rounded-[10px] bg-slate-200/70 text-sm max-sm:text-base font-normal text-slate-700 resize-none focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600" />
      </label>
    </Fenetre>
  );
}

/** `vendeurs`: tills an administrator can give money to. Left out for a seller. */
export function TransfertModal({ vendeurs = [], compteInitial = "especes", disponibles, onClose, onSaved }: WindowProps & { vendeurs?: Vendeur[]; compteInitial?: string; disponibles?: Disponibles }) {
  const [source,      setSource]      = useState(compteInitial);
  const [destination, setDestination] = useState(compteInitial === "especes" ? "mix_by_yas" : "especes");
  const [montant,     setMontant]     = useState("");
  const [description, setDescription] = useState("");
  const vendeur = vendeurs.find(v => `caisse-${v.id}` === destination);
  const defaut  = vendeur ? `Argent donné à ${vendeur.nom}` : `Transfert ${COMPTES[source]} → ${COMPTES[destination]}`;

  async function save() {
    if (source === destination) return "Choisissez deux comptes différents.";
    const error = await send("/api/admin/finance", "POST", {
      type: "transfert", mode_paiement: source,
      ...(vendeur ? { caisse_destination: vendeur.id } : { compte_destination: destination }),
      description: description.trim() || defaut, montant: Number(montant), date_entree: today(),
    });
    if (!error) onSaved("Transfert enregistré ✓");
    return error;
  }

  return (
    <Fenetre title="Transfert entre comptes" submitLabel="Valider le transfert" onSubmit={save} onClose={onClose}>
      <Montant value={montant} onChange={setMontant} />
      <div className="grid grid-cols-2 gap-3">
        <Compte label="De" value={source} onChange={setSource} />
        <Compte label="Vers" value={destination} onChange={setDestination} vendeurs={vendeurs} />
      </div>
      <Disponible compte={source} disponibles={disponibles} />
      {vendeur && (
        <p className="text-sm text-slate-600">
          {source === "especes" ? "L'argent sort de la caisse principale" : `L'argent sort du compte ${COMPTES[source]}`} et arrive en espèces dans la caisse de {vendeur.nom}.
        </p>
      )}
      <label className={LABEL}>
        Note <span className="font-normal text-slate-500">(optionnel)</span>
        <input type="text" maxLength={1000} value={description} placeholder={defaut} onChange={e => setDescription(e.target.value)} className={`${INPUT} mt-1.5 font-normal`} />
      </label>
    </Fenetre>
  );
}

export function SuppressionModal({ entry, onClose, onSaved }: WindowProps & { entry: FinanceEntry }) {
  async function remove() {
    const error = await send(`/api/admin/finance/${entry.id}`, "DELETE");
    if (!error) onSaved("Écriture supprimée ✓");
    return error;
  }
  return (
    <Fenetre title="Supprimer cette écriture ?" submitLabel="Supprimer" danger onSubmit={remove} onClose={onClose}>
      <p className="p-3 rounded-[10px] bg-slate-100 text-sm font-semibold text-slate-900 break-words">{entry.description || entry.reference} · <span className="whitespace-nowrap">{formatPrice(entry.montant)}</span></p>
      <p className="text-sm text-slate-600">Le solde de la caisse sera recalculé. Cette action est irréversible.</p>
    </Fenetre>
  );
}
