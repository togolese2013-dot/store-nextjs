"use client";

import { useCallback, useEffect, useState } from "react";
import { Bell, Loader2 } from "lucide-react";
import { Interrupteur, Partie } from "@/components/admin/Champ";
import { Chargement, Erreur, Flash } from "@/components/admin/Fenetre";
import { CARD, PRIMARY, SECONDARY } from "@/components/admin/ui";
import { activer, lireEtat, quitterAppareil, type CompteAppareil, type EtatAppareil } from "@/lib/notifications-appareil";
import type { TypeNotification } from "@/lib/notifications-regles";
import { sendJson } from "@/lib/send-json";

interface Data { cle: string | null; types: { type: TypeNotification; label: string; recevoir: boolean }[] }

const AIDE: Record<Exclude<EtatAppareil, "actif" | "coupe">, string> = {
  bloque:     "Les notifications sont bloquées pour ce site. Autorisez-les dans les réglages du navigateur, puis rechargez la page.",
  installer:  "Sur iPhone et iPad, ajoutez d'abord l'admin à l'écran d'accueil : bouton Partager, puis « Sur l'écran d'accueil ». Ouvrez-la ensuite depuis cette icône.",
  impossible: "Ce navigateur ne reçoit pas les notifications. Essayez avec Chrome, Edge ou Firefox.",
};

/** Notifications of this device, and the ones this person wants. */
export default function CompteNotifications({ compte }: { compte: CompteAppareil }) {
  const [data,  setData]  = useState<Data | null>(null);
  const [etat,  setEtat]  = useState<EtatAppareil | null>(null);
  const [busy,  setBusy]  = useState(false);
  const [error, setError] = useState("");
  const [flash, setFlash] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const res  = await fetch("/api/admin/notifications", { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      setData(body); setEtat(await lireEtat(compte));
    } catch (err) {
      setError((err as Error).message || "Les notifications n'ont pas pu être chargées.");
    }
  }, [compte]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(""), 3000);
    return () => clearTimeout(timer);
  }, [flash]);

  async function run(action: () => Promise<string | null>, done: string) {
    if (busy) return;
    setBusy(true); setError("");
    const failure = await action();
    if (failure) setError(failure); else setFlash(done);
    setEtat(await lireEtat(compte));
    setBusy(false);
  }

  async function choisir(type: TypeNotification, recevoir: boolean) {
    const poser = (valeur: boolean) => setData(d => d && { ...d, types: d.types.map(t => t.type === type ? { ...t, recevoir: valeur } : t) });
    poser(recevoir); setError("");
    const { error: failure } = await sendJson("/api/admin/notifications", "PUT", { type, recevoir });
    if (failure) { poser(!recevoir); setError(failure); }
  }

  if (!data || !etat) return error ? <Erreur message={error} onRetry={load} /> : <Chargement />;
  if (data.types.length === 0) return null; // nothing this account may receive

  return (
    <div className={`${CARD} p-5`}>
      <Flash message={flash} />
      <Partie title="Notifications" detail="Reçues même quand l'admin est fermée.">
        {error && <Erreur message={error} />}
        {!data.cle ? (
          <p className="text-sm text-slate-600">Pas encore configurées sur le serveur.</p>
        ) : etat === "actif" ? (
          <div className="flex flex-wrap items-center gap-2">
            <p className="flex-1 min-w-48 text-sm font-semibold text-emerald-800">Activées sur cet appareil</p>
            <button type="button" disabled={busy} className={SECONDARY}
              onClick={() => run(async () => (await sendJson("/api/admin/notifications/essai", "POST")).error, "Notification d'essai envoyée")}>Envoyer un essai</button>
            <button type="button" disabled={busy} className={SECONDARY}
              onClick={() => run(async () => { await quitterAppareil(compte); return null; }, "Notifications désactivées ici")}>Désactiver ici</button>
          </div>
        ) : etat === "coupe" ? (
          <button type="button" disabled={busy} onClick={() => run(() => activer(data.cle!, compte), "Notifications activées")} className={PRIMARY}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Bell className="w-4 h-4" />} Activer sur cet appareil
          </button>
        ) : (
          <p className="text-sm text-slate-600">{AIDE[etat]}</p>
        )}
        {data.cle && (
          <div className="space-y-1">
            {data.types.map(t => <Interrupteur key={t.type} label={t.label} checked={t.recevoir} onChange={v => choisir(t.type, v)} />)}
          </div>
        )}
      </Partie>
    </div>
  );
}
