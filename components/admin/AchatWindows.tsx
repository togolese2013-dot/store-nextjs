"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, Trash2, UserPlus } from "lucide-react";
import type { Achat, AchatItem, Fournisseur } from "@/lib/admin-db";
import { sendJson } from "@/lib/send-json";
import { formatPrice } from "@/lib/utils";
import { Champ, Liste } from "@/components/admin/Champ";
import ChoixProduit, { type ChoixOption } from "@/components/admin/ChoixProduit";
import Fenetre, { Boutons, Erreur } from "@/components/admin/Fenetre";
import { ICON_BUTTON } from "@/components/admin/RowMenu";
import { AMBER, GREEN, GREY, Tag } from "@/components/admin/VentesTable";
import { AREA, INPUT, PRIMARY, SECONDARY } from "@/components/admin/ui";

export interface AchatProduct { id: number; nom: string; reference: string; stock_magasin: number; stock_boutique: number }

export const statutAchat = ({ statut, partiel }: Pick<Achat, "statut" | "partiel">) => partiel ? { label: "Reçu en partie", color: AMBER } : statut === "recu" ? { label: "Reçu", color: GREEN } : statut === "en_attente" ? { label: "En attente", color: AMBER } : { label: String(statut), color: GREY };
export const TRANSPORTS: Record<string, string> = { avion: "Avion", bateau: "Bateau" };

/** Day of a purchase, "2026-04-14": the database may give a text or a Date. */
export const isoDay = (value: string | Date) => typeof value === "string" ? value.slice(0, 10) : value.toISOString().slice(0, 10);
export const frDay  = (value: string | Date) => isoDay(value).split("-").reverse().join("/");

/** Items of a purchase. null while loading. */
function useAchatItems(id: number | undefined) {
  const [items,  setItems]  = useState<AchatItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    if (id === undefined) return;
    setFailed(false);
    try {
      const res = await fetch(`/api/admin/achats/${id}`);
      if (!res.ok) throw new Error();
      const data = await res.json();
      setItems(data.achat?.items ?? []);
    } catch { setFailed(true); }
  }, [id]);
  useEffect(() => { load(); }, [load]);
  return { items, failed, load };
}

const Attente = () => <p role="status" className="py-10 flex justify-center text-slate-500"><Loader2 className="w-6 h-6 animate-spin" /><span className="sr-only">Chargement…</span></p>;
const ECHEC   = "Les articles n'ont pas pu être chargés.";

export function AchatDetail({ achat, onClose }: { achat: Achat; onClose: () => void }) {
  const { items, failed, load } = useAchatItems(achat.id);
  const infos = [
    ["Fournisseur", achat.fournisseur_nom ?? "—"], ["Date", frDay(achat.date_achat)],
    ["Transport", (achat.transport && TRANSPORTS[achat.transport]) || "—"],
  ];
  return (
    <Fenetre title={`Achat ${achat.reference}`} onClose={onClose}>
      <div className="space-y-4">
        <Tag {...statutAchat(achat)} />
        <dl className="space-y-1.5 text-sm">
          {infos.map(([label, value]) => <div key={label} className="flex justify-between gap-4"><dt className="text-slate-600">{label}</dt><dd className="min-w-0 text-right font-semibold text-slate-900 break-words">{value}</dd></div>)}
        </dl>
        {achat.notes && <p className="p-3 rounded-[10px] bg-slate-100 text-sm text-slate-700 whitespace-pre-line break-words">{achat.notes}</p>}
        {failed ? <Erreur message={ECHEC} onRetry={load} /> : !items ? <Attente /> : (
          <ul className="divide-y divide-slate-100 border-y border-slate-200">
            {items.map(item => (
              <li key={item.id} className="flex items-baseline justify-between gap-4 py-2.5 text-sm">
                <span className="min-w-0"><span className="block font-semibold text-slate-900 break-words">{item.designation}</span><span className="text-xs text-slate-600 tabular-nums">{item.quantite} × {formatPrice(Number(item.prix_unitaire))}</span>{item.quantite_recue != null && <span className="block text-xs text-slate-600 tabular-nums">{item.quantite_recue} reçu{item.quantite_recue > 1 ? "s" : ""}{item.quantite_abimee ? `, ${item.quantite_abimee} abîmé${item.quantite_abimee > 1 ? "s" : ""}` : ""}</span>}</span>
                <span className="shrink-0 font-semibold text-slate-900 tabular-nums">{formatPrice(item.quantite * item.prix_unitaire)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="flex items-baseline justify-between gap-4 text-sm font-semibold text-slate-900">Total <span className="text-xl font-bold tabular-nums">{formatPrice(Number(achat.montant_total))}</span></p>
        <button type="button" onClick={onClose} className={`${SECONDARY} w-full`}>Fermer</button>
      </div>
    </Fenetre>
  );
}

interface Ligne { key: number; produit_id: number | null; designation: string; quantite: string; prix: string }
interface Option extends ChoixOption { id: number }

let lastKey = 0;
const nouvelleLigne = (): Ligne => ({ key: ++lastKey, produit_id: null, designation: "", quantite: "", prix: "" });

interface FormProps {
  achat:        Achat | null;
  fournisseurs: Fournisseur[];
  products:     AchatProduct[];
  onClose:      () => void;
  onSaved:      () => void;
}

export function AchatForm({ achat, fournisseurs: initialFournisseurs, products, onClose, onSaved }: FormProps) {
  const { items, failed, load } = useAchatItems(achat?.id);
  const [fournisseurs, setFournisseurs] = useState(initialFournisseurs);
  const [form, setForm] = useState({
    fournisseur: achat?.fournisseur_id ? String(achat.fournisseur_id) : "", transport: achat?.transport ?? "",
    date: achat ? isoDay(achat.date_achat) : new Date().toISOString().slice(0, 10), note: achat?.notes ?? "",
  });
  const [lignes,  setLignes]  = useState<Ligne[]>(() => [nouvelleLigne()]);
  const [newName, setNewName] = useState<string | null>(null); // null: field closed
  const [adding,  setAdding]  = useState(false);
  const [saving,  setSaving]  = useState(false);
  const [error,   setError]   = useState("");

  useEffect(() => {
    if (items?.length) setLignes(items.map(i => ({ ...nouvelleLigne(), produit_id: i.produit_id, designation: i.designation, quantite: String(i.quantite), prix: String(Number(i.prix_unitaire)) })));
  }, [items]);

  // Counted lines stay as they are
  const commencee = Boolean(items?.some(i => i.quantite_recue || i.quantite_abimee));
  const options: Option[] = products.map(p => ({ key: String(p.id), id: p.id, nom: p.nom, reference: p.reference, detail: `Magasin ${p.stock_magasin} · Boutique ${p.stock_boutique}` }));
  const update = (key: number, patch: Partial<Ligne>) => setLignes(list => list.map(l => l.key === key ? { ...l, ...patch } : l));
  const total  = lignes.reduce((sum, l) => sum + (Number(l.quantite) || 0) * (Number(l.prix) || 0), 0);

  async function addFournisseur() {
    const nom = newName?.trim();
    if (!nom || adding) return;
    setAdding(true); setError("");
    const { error: failure, data } = await sendJson("/api/admin/fournisseurs", "POST", { nom });
    setAdding(false);
    if (failure) { setError(failure); return; }
    const id = Number(data.id);
    setFournisseurs(list => [...list, { id, nom, contact: null, telephone: null, email: null, adresse: null, note: null, created_at: new Date().toISOString() }]);
    setForm(f => ({ ...f, fournisseur: String(id) }));
    setNewName(null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const filled = lignes.filter(l => l.designation.trim() || l.quantite || l.prix);
    if (!filled.length) { setError("Ajoutez au moins un article."); return; }
    const wrong = filled.find(l => !l.designation.trim() || !(Number(l.quantite) > 0));
    if (wrong) { setError(wrong.designation.trim() ? `Indiquez la quantité de « ${wrong.designation.trim()} ».` : "Un article n'a pas de nom."); return; }
    setSaving(true); setError("");
    const { error: failure } = await sendJson(`/api/admin/achats${achat ? `/${achat.id}` : ""}`, achat ? "PATCH" : "POST", {
      fournisseur_id: form.fournisseur ? Number(form.fournisseur) : null,
      date_achat:     form.date,
      transport:      form.transport || null,
      note:           form.note.trim() || null,
      ...(commencee ? {} : { items: filled.map(l => ({ produit_id: l.produit_id, designation: l.designation.trim(), quantite: Number(l.quantite), prix_unitaire: Number(l.prix) || 0 })) }),
    });
    if (failure) { setError(failure); setSaving(false); return; }
    onSaved();
  }

  return (
    <Fenetre title={achat ? "Modifier l'achat" : "Nouvel achat"} subtitle={achat?.reference} wide stay busy={saving} onClose={onClose}>
      {/* Without its items, saving would erase them */}
      {achat && failed ? <Erreur message={ECHEC} onRetry={load} /> : achat && !items ? <Attente /> : (
        <form onSubmit={submit} className="space-y-5">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <Champ label="Fournisseur">
                <Liste value={form.fournisseur} onChange={e => setForm({ ...form, fournisseur: e.target.value })}>
                  <option value="">Choisir…</option>
                  {fournisseurs.map(f => <option key={f.id} value={f.id}>{f.nom}</option>)}
                </Liste>
              </Champ>
              {newName === null
                ? <button type="button" onClick={() => setNewName("")} className="mt-1.5 inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-800 hover:underline"><UserPlus className="w-4 h-4" /> Nouveau fournisseur</button>
                : (
                  <div className="mt-2 flex gap-2">
                    <input aria-label="Nom du nouveau fournisseur" autoFocus value={newName} onChange={e => setNewName(e.target.value)} placeholder="Nom" className={INPUT}
                      onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addFournisseur(); } }} />
                    <button type="button" onClick={addFournisseur} disabled={adding || !newName.trim()} className={`${PRIMARY} shrink-0`}>{adding && <Loader2 className="w-4 h-4 animate-spin" />} Créer</button>
                  </div>
                )}
            </div>
            <Champ label="Date"><input type="date" required value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} className={INPUT} /></Champ>
            <Champ label="Transport">
              <Liste value={form.transport} onChange={e => setForm({ ...form, transport: e.target.value })}>
                <option value="">Non précisé</option>
                {Object.entries(TRANSPORTS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Liste>
            </Champ>
            <Champ label="Note" detail="facultatif"><textarea value={form.note} rows={2} onChange={e => setForm({ ...form, note: e.target.value })} className={AREA} /></Champ>
          </div>

          <div className="space-y-2" inert={commencee}>
            <h3 className="text-base font-bold text-slate-900">Articles</h3>
            {commencee && <p className="text-sm text-slate-600">La réception a commencé : les articles ne changent plus.</p>}
            {achat?.statut === "recu" && !commencee && <p className="text-sm text-slate-600">Achat déjà reçu : changer les quantités ici ne change pas le stock.</p>}
            {lignes.map((l, i) => {
              const produit = products.find(p => p.id === l.produit_id);
              return (
                <div key={l.key} className="p-3 rounded-[12px] bg-slate-50">
                  <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_110px_130px_auto] gap-2 items-start">
                    <div className="max-sm:col-span-3 min-w-0">
                      <ChoixProduit options={options} value={l.designation} placeholder="Produit, ou nom libre" onText={designation => update(l.key, { designation, produit_id: null })}
                        onChoose={o => update(l.key, { designation: o.nom, produit_id: o.id })} />
                    </div>
                    <input type="number" inputMode="numeric" min={1} aria-label={`Quantité, article ${i + 1}`} placeholder="Quantité" value={l.quantite} onChange={e => update(l.key, { quantite: e.target.value })} className={INPUT} />
                    <input type="number" inputMode="numeric" min={0} aria-label={`Prix unitaire, article ${i + 1}`} placeholder="Prix unitaire" value={l.prix} onChange={e => update(l.key, { prix: e.target.value })} className={INPUT} />
                    <button type="button" aria-label={`Retirer l'article ${i + 1}`} disabled={lignes.length === 1} onClick={() => setLignes(list => list.filter(x => x.key !== l.key))} className={`${ICON_BUTTON} h-11 disabled:opacity-30`}><Trash2 className="w-4 h-4" /></button>
                  </div>
                  {produit
                    ? <p className="mt-1.5 text-xs text-slate-600">En stock : {produit.stock_magasin} au magasin, {produit.stock_boutique} en boutique</p>
                    : l.designation.trim() && <p className="mt-1.5 text-xs text-slate-600">Hors catalogue : la réception n&apos;ajoutera rien au stock.</p>}
                </div>
              );
            })}
            <button type="button" onClick={() => setLignes(list => [...list, nouvelleLigne()])} className={`${SECONDARY} w-full`}><Plus className="w-4 h-4" /> Ajouter un article</button>
          </div>

          <p className="flex items-baseline justify-between gap-4 text-sm font-semibold text-slate-900">Total <span className="text-xl font-bold tabular-nums">{formatPrice(total)}</span></p>
          {error && <Erreur message={error} />}
          <Boutons label="Enregistrer" saving={saving} closeLabel="Annuler" onClose={onClose} />
        </form>
      )}
    </Fenetre>
  );
}
