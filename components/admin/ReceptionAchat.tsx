"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { PackageCheck, ScanLine } from "lucide-react";
import type { Achat } from "@/lib/admin-db";
import type { LigneReception } from "@/lib/receptions";
import { sendJson } from "@/lib/send-json";
import { codeProduit } from "@/lib/ventes-regles";
import { Interrupteur, Liste } from "@/components/admin/Champ";
import Fenetre, { Boutons, Chargement, Erreur } from "@/components/admin/Fenetre";
import type { ScanResult } from "@/components/admin/ScanProduits";
import { INPUT, SECONDARY } from "@/components/admin/ui";

const ScanProduits = dynamic(() => import("@/components/admin/ScanProduits"), { ssr: false });

interface Saisie { recue: string; abimee: string; variante: string }
const VIDE: Saisie = { recue: "", abimee: "", variante: "" };
const reste = (l: LigneReception) => Math.max(0, l.quantite - l.recue - l.abimee);

/** What has just arrived, line by line. The rest stays expected, unless it is closed. */
export default function ReceptionAchat({ achat, onClose, onSaved }: { achat: Achat; onClose: () => void; onSaved: (message: string) => void }) {
  const [lignes,   setLignes]   = useState<LigneReception[] | null>(null);
  const [saisies,  setSaisies]  = useState<Record<number, Saisie>>({});
  const [clore,    setClore]    = useState(false);
  const [scanning, setScanning] = useState(false);
  const [saving,   setSaving]   = useState(false);
  const [error,    setError]    = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const res  = await fetch(`/api/admin/achats/${achat.id}/reception`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error();
      setLignes(data.lignes);
    } catch { setError("Les articles n'ont pas pu être chargés."); }
  }, [achat.id]);
  useEffect(() => { load(); }, [load]);

  if (!lignes) return <Fenetre title="Recevoir l'achat" subtitle={achat.reference} onClose={onClose}>{error ? <Erreur message={error} onRetry={load} /> : <Chargement />}</Fenetre>;

  const saisie  = (l: LigneReception) => saisies[l.id] ?? VIDE;
  const arrive  = (l: LigneReception) => (Number(saisie(l).recue) || 0) + (Number(saisie(l).abimee) || 0);
  const change  = (l: LigneReception, patch: Partial<Saisie>) => setSaisies(all => ({ ...all, [l.id]: { ...VIDE, ...all[l.id], ...patch } }));
  const attendues = lignes.filter(l => reste(l) > 0);
  const manque  = attendues.some(l => arrive(l) < reste(l));
  const total   = attendues.reduce((sum, l) => sum + arrive(l), 0);

  function scanned(code: string): ScanResult {
    for (const l of attendues) {
      const variante = l.variantes.find(v => codeProduit({ reference: v.reference || l.reference, variant_id: v.id }) === code);
      if (!variante && (l.variantes.length > 0 || !l.reference || l.reference !== code)) continue;
      if (variante && saisie(l).variante && saisie(l).variante !== String(variante.id)) {
        return { ok: false, titre: `${l.nom} — ${variante.nom}`, detail: "Une seule variante à la fois : validez d'abord l'autre." };
      }
      if (arrive(l) >= reste(l)) return { ok: false, titre: l.nom, detail: `Les ${reste(l)} attendus sont déjà comptés.` };
      const recue = (Number(saisie(l).recue) || 0) + 1;
      change(l, { recue: String(recue), ...(variante ? { variante: String(variante.id) } : {}) });
      return { ok: true, titre: l.nom, detail: `${recue} sur ${reste(l)}` };
    }
    return { ok: false, titre: "Article non attendu", detail: "Il ne fait pas partie de ce qui reste à recevoir." };
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const trop = attendues.find(l => arrive(l) > reste(l));
    if (trop) return setError(`« ${trop.nom} » : il reste ${reste(trop)} à recevoir.`);
    const sansVariante = attendues.find(l => l.variantes.length > 0 && Number(saisie(l).recue) > 0 && !saisie(l).variante);
    if (sansVariante) return setError(`Choisissez la variante reçue pour « ${sansVariante.nom} ».`);
    if (total === 0 && !clore) return setError("Indiquez au moins une quantité reçue.");
    setSaving(true); setError("");
    const { error: failure, data } = await sendJson(`/api/admin/achats/${achat.id}`, "PATCH", {
      action: "recevoir", clore: clore && manque,
      lignes: attendues.filter(l => arrive(l) > 0).map(l => ({ id: l.id, variant_id: Number(saisie(l).variante) || null, recue: Number(saisie(l).recue) || 0, abimee: Number(saisie(l).abimee) || 0 })),
    });
    if (failure) { setError(failure); setSaving(false); return; }
    onSaved(data.termine ? "Achat reçu, stock mis à jour ✓" : "Reçu en partie, stock mis à jour ✓");
  }

  return (
    <>
      <Fenetre title="Recevoir l'achat" subtitle={achat.reference} wide stay busy={saving} onClose={onClose}>
        <form onSubmit={submit} className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setSaisies(all => Object.fromEntries(attendues.map(l => [l.id, { ...VIDE, ...all[l.id], recue: String(Math.max(0, reste(l) - (Number(all[l.id]?.abimee) || 0))) }])))} className={SECONDARY}><PackageCheck className="w-4 h-4" /> Tout est arrivé</button>
            <button type="button" onClick={() => setScanning(true)} className={SECONDARY}><ScanLine className="w-4 h-4" /> Scanner</button>
          </div>
          <ul className="space-y-2">
            {lignes.map(l => {
              const deja = [l.recue > 0 && `${l.recue} reçu${l.recue > 1 ? "s" : ""}`, l.abimee > 0 && `${l.abimee} abîmé${l.abimee > 1 ? "s" : ""}`].filter(Boolean).join(", ");
              return (
                <li key={l.id} className="p-3 rounded-[12px] bg-slate-50">
                  <p className="font-semibold text-slate-900 break-words">{l.nom}</p>
                  <p className="text-[13px] text-slate-600">{reste(l) > 0 ? `${reste(l)} à recevoir sur ${l.quantite}` : `Complet : ${l.quantite}`}{deja && ` (${deja})`}{!l.produit_id && ". Hors catalogue, sans stock"}</p>
                  {reste(l) > 0 && (
                    <div className="mt-2 grid grid-cols-2 sm:grid-cols-[110px_110px_minmax(0,1fr)] gap-2">
                      <label className="text-xs font-semibold text-slate-700">Reçus<input type="number" inputMode="numeric" min={0} max={reste(l)} value={saisie(l).recue} onChange={e => change(l, { recue: e.target.value })} className={INPUT} /></label>
                      <label className="text-xs font-semibold text-slate-700">Abîmés<input type="number" inputMode="numeric" min={0} max={reste(l)} value={saisie(l).abimee} onChange={e => change(l, { abimee: e.target.value })} className={INPUT} /></label>
                      {l.variantes.length > 0 && (
                        <label className="max-sm:col-span-2 text-xs font-semibold text-slate-700">Variante
                          <Liste value={saisie(l).variante} onChange={e => change(l, { variante: e.target.value })}>
                            <option value="">Choisir…</option>
                            {l.variantes.map(v => <option key={v.id} value={v.id}>{v.nom}</option>)}
                          </Liste>
                        </label>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="text-sm text-slate-600">Les articles abîmés n&apos;entrent pas dans le stock.</p>
          {manque && <Interrupteur label="Ne plus attendre le reste" checked={clore} onChange={setClore} />}
          {error && <Erreur message={error} />}
          <Boutons label="Valider la réception" saving={saving} closeLabel="Annuler" onClose={onClose} />
        </form>
      </Fenetre>
      {scanning && <ScanProduits articles={total} onCode={scanned} onClose={() => setScanning(false)} />}
    </>
  );
}
