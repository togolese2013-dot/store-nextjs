"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Gift, Loader2 } from "lucide-react";
import type { ClientPoints, MouvementPoints, SoldePoints } from "@/lib/fidelite";
import { formatPoints, FRANCS_PAR_POINT, valeurPoints } from "@/lib/clients-regles";
import { sendJson } from "@/lib/send-json";
import { formatPrice } from "@/lib/utils";
import ChiffreClient from "@/components/admin/ChiffreClient";
import Fenetre, { Boutons, Erreur } from "@/components/admin/Fenetre";
import HistoriquePoints from "@/components/admin/HistoriquePoints";
import { MOBILE_CARDS } from "@/components/admin/mobileCards";
import PageHeader from "@/components/admin/PageHeader";
import { choice, EMPTY, INPUT, LABEL, ROW_CARDS, SECONDARY, TABLE_BOX, TD, TH, TH_END, THEAD } from "@/components/admin/ui";

const n     = (value: number) => value.toLocaleString("fr-FR");
const solde = (points: number) => `${formatPoints(points)}, soit ${formatPrice(valeurPoints(Math.max(0, points)))}`;

function Historique({ client, canAdjust, onAdjust, onClose }: { client: ClientPoints; canAdjust: boolean; onAdjust: () => void; onClose: () => void }) {
  const [data,  setData]  = useState<(SoldePoints & { mouvements: MouvementPoints[] }) | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setError("");
    const res = await fetch(`/api/admin/fidelite/${client.id}/historique`).catch(() => null);
    if (res?.ok) setData(await res.json());
    else setError("L'historique n'a pas pu être chargé.");
  }, [client.id]);
  useEffect(() => { load(); }, [load]);

  return (
    <Fenetre title={client.nom} subtitle={solde(data?.solde ?? client.solde)} onClose={onClose}>
      <div className="space-y-4">
        {error ? <Erreur message={error} onRetry={load} /> : data ? <HistoriquePoints mouvements={data.mouvements} /> : <Loader2 aria-label="Chargement" className="w-6 h-6 mx-auto my-6 animate-spin text-slate-500" />}
        {canAdjust && <button type="button" onClick={onAdjust} className={`${SECONDARY} w-full`}>Ajuster les points</button>}
      </div>
    </Fenetre>
  );
}

function Ajustement({ client, onDone, onClose }: { client: ClientPoints; onDone: () => void; onClose: () => void }) {
  const [ajouter, setAjouter] = useState(true);
  const [nombre,  setNombre]  = useState("");
  const [motif,   setMotif]   = useState("");
  const [saving,  setSaving]  = useState(false);
  const [error,   setError]   = useState("");
  const points  = (ajouter ? 1 : -1) * (Number(nombre) || 0);
  const nouveau = client.solde + points;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (!Number.isInteger(points) || Number(nombre) <= 0) { setError("Saisissez un nombre de points."); return; }
    if (nouveau < 0) { setError("Ce client n'a pas assez de points."); return; }
    if (!motif.trim()) { setError("Le motif est obligatoire."); return; }
    setSaving(true); setError("");
    const { error: failure } = await sendJson(`/api/admin/fidelite/${client.id}/ajustement`, "POST", { points, motif: motif.trim() });
    if (failure) { setError(failure); setSaving(false); return; }
    onDone();
  }

  return (
    <Fenetre title="Ajuster les points" subtitle={`${client.nom}, ${formatPoints(client.solde)}`} busy={saving} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          <button type="button" aria-pressed={ajouter} onClick={() => setAjouter(true)} className={choice(ajouter)}>Ajouter</button>
          <button type="button" aria-pressed={!ajouter} onClick={() => setAjouter(false)} className={choice(!ajouter)}>Retirer</button>
        </div>
        <label className={LABEL}>Nombre de points
          <input type="number" inputMode="numeric" min={1} step={1} value={nombre} onChange={e => { setNombre(e.target.value); setError(""); }} className={`${INPUT} mt-1.5 font-normal tabular-nums`} />
        </label>
        <label className={LABEL}>Motif (obligatoire)
          <input value={motif} maxLength={255} onChange={e => { setMotif(e.target.value); setError(""); }} placeholder="Geste commercial" className={`${INPUT} mt-1.5 font-normal`} />
        </label>
        {points !== 0 && nouveau >= 0 && (
          <p role="status" className="px-3 py-2.5 rounded-[10px] bg-emerald-100 text-emerald-800 text-sm">Nouveau solde : <b className="font-bold">{formatPoints(nouveau)}</b>, soit {formatPrice(valeurPoints(nouveau))}</p>
        )}
        {error && <Erreur message={error} />}
        <Boutons label="Enregistrer" saving={saving} onClose={onClose} />
      </form>
    </Fenetre>
  );
}

export default function FideliteManager({ clients, canAdjust }: { clients: ClientPoints[]; canAdjust: boolean }) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [open,   setOpen]   = useState<{ client: ClientPoints; ajuster: boolean } | null>(null);

  const query  = search.trim().toLowerCase(), digits = query.replace(/\D/g, "");
  const shown  = clients.filter(c => !query || c.nom.toLowerCase().includes(query) || (digits !== "" && (c.telephone ?? "").replace(/\D/g, "").includes(digits)));
  const reste    = clients.reduce((s, c) => s + Math.max(0, c.solde), 0);
  const utilises = clients.reduce((s, c) => s + c.utilises, 0);

  return (
    <div className="space-y-3 max-w-5xl">
      <PageHeader title="Fidélité" searchValue={search} onSearchChange={setSearch} onSearch={e => e.preventDefault()} searchPlaceholder="Nom ou téléphone" />

      <div className="grid sm:grid-cols-3 gap-2 sm:gap-3">
        <ChiffreClient label="Clients avec des points" value={n(clients.filter(c => c.solde > 0).length)} detail={`${FRANCS_PAR_POINT} F payés = 1 point`} />
        <ChiffreClient label="Points à utiliser" value={n(reste)} detail={`${formatPrice(valeurPoints(reste))} de réduction`} />
        <ChiffreClient label="Points déjà utilisés" value={n(utilises)} detail={`${formatPrice(valeurPoints(utilises))} accordés`} />
      </div>

      {shown.length === 0 ? (
        <div className={EMPTY}>
          <Gift className="w-10 h-10 opacity-30" />
          <p className="font-semibold">{query ? "Aucun client trouvé" : "Aucun point pour l'instant"}</p>
          {!query && <p className="text-sm">Les points arrivent quand une vente est entièrement payée.</p>}
        </div>
      ) : (
        <div className={`${TABLE_BOX} ${ROW_CARDS}`}>
          <table className={`w-full text-sm ${MOBILE_CARDS}`}>
            <thead className={THEAD}>
              <tr>
                <th scope="col" className={TH}>Client</th>
                <th scope="col" className={TH_END}>Gagnés</th>
                <th scope="col" className={TH_END}>Utilisés</th>
                <th scope="col" className={TH_END}>Solde</th>
                <th scope="col" className={TH_END}>Valeur</th>
                <th scope="col" className={TH_END}><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="lg:divide-y lg:divide-slate-100">
              {shown.map(c => (
                <tr key={c.id}>
                  <td data-primary className={TD}><b className="block font-semibold text-slate-900 break-words">{c.nom}</b><span className="text-xs text-slate-600">{c.telephone}</span></td>
                  <td data-label="Gagnés" className={`${TD} text-right tabular-nums`}>{n(c.gagnes)}</td>
                  <td data-label="Utilisés" className={`${TD} text-right tabular-nums`}>{n(c.utilises)}</td>
                  <td data-label="Solde" className={`${TD} text-right font-bold text-emerald-700 tabular-nums`}>{n(c.solde)}</td>
                  <td data-label="Valeur" className={`${TD} text-right tabular-nums whitespace-nowrap`}>{formatPrice(valeurPoints(Math.max(0, c.solde)))}</td>
                  <td data-actions className={`${TD} text-right`}>
                    <button type="button" aria-label={`Historique de ${c.nom}`} onClick={() => setOpen({ client: c, ajuster: false })} className="font-semibold text-emerald-700 underline underline-offset-2 rounded-[6px] focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">Historique</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {open && (open.ajuster
        ? <Ajustement client={open.client} onClose={() => setOpen(null)} onDone={() => { setOpen(null); router.refresh(); }} />
        : <Historique client={open.client} canAdjust={canAdjust} onAdjust={() => setOpen({ ...open, ajuster: true })} onClose={() => setOpen(null)} />)}
    </div>
  );
}
