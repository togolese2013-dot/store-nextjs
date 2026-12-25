"use client";

import { useState } from "react";
import { MessageCircle } from "lucide-react";
import type { ClientARelancer, TypeRelance } from "@/lib/relances-clients";
import { formatAnniversaire, formatPoints, POINTS_MINIMUM, valeurPoints } from "@/lib/clients-regles";
import { lienWhatsApp } from "@/lib/recu";
import { sendJson } from "@/lib/send-json";
import { formatPrice } from "@/lib/utils";
import Fenetre, { Boutons, Erreur } from "@/components/admin/Fenetre";
import { AREA, LABEL, PRIMARY } from "@/components/admin/ui";

const prenom = (nom: string) => nom.trim().split(/\s+/)[0];

function messageOf(client: ClientARelancer, type: TypeRelance): string {
  if (type === "inactif") {
    return `Bonjour ${prenom(client.nom)}, cela fait un moment que nous n'avons pas eu votre visite chez Togolese.\n\nDe nouveaux articles vous attendent en boutique et sur togolese.tg. À bientôt !`;
  }
  const points = client.points >= POINTS_MINIMUM
    ? `\n\nVous avez ${formatPoints(client.points)}, soit ${formatPrice(valeurPoints(client.points))} de réduction à utiliser en boutique.` : "";
  return `Bon anniversaire ${prenom(client.nom)} ! Toute l'équipe de Togolese vous souhaite une très belle journée.${points}`;
}

/** Message to read again, then to send from WhatsApp. The team says itself whether it was sent. */
export default function MessageRelance({ client, type, onSent, onClose }: { client: ClientARelancer; type: TypeRelance; onSent: () => void; onClose: () => void }) {
  const [texte,  setTexte]  = useState(() => messageOf(client, type));
  const [opened, setOpened] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error,  setError]  = useState("");
  const lien = lienWhatsApp(client.telephone, texte);

  async function confirm() {
    if (saving) return;
    setSaving(true); setError("");
    const { error: failure } = await sendJson("/api/admin/relances-clients", "POST", { client_id: client.id, type });
    if (failure) { setError(failure); setSaving(false); return; }
    onSent();
  }

  if (opened) {
    return (
      <Fenetre title="Message envoyé ?" subtitle={client.nom} busy={saving} stay onClose={onClose}>
        <div className="space-y-4 text-sm">
          <p className="text-slate-600">WhatsApp s&apos;est ouvert avec votre message. L&apos;avez-vous envoyé ?</p>
          <p className="px-3 py-2.5 rounded-[10px] bg-emerald-100 text-emerald-800">Si oui, ce client passe dans « Déjà relancés » pendant 30 jours.</p>
          {error && <Erreur message={error} />}
          <Boutons label="Oui, envoyé" saving={saving} onClick={confirm} closeLabel="Non, pas encore" onClose={onClose} />
        </div>
      </Fenetre>
    );
  }
  return (
    <Fenetre title="Message" subtitle={client.nom} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p className="flex justify-between gap-3">
          <span className="text-slate-600">{type === "anniversaire" ? "Anniversaire" : "Dernier achat"}</span>
          <b className="font-semibold text-slate-900">{type === "anniversaire" ? client.anniversaire && formatAnniversaire(client.anniversaire) : client.dernier?.split("-").reverse().join("/")}</b>
        </p>
        <label className={LABEL}>Message (modifiable)
          <textarea rows={8} value={texte} onChange={e => setTexte(e.target.value)} className={`${AREA} mt-1.5 font-normal leading-relaxed`} />
        </label>
        {lien && texte.trim()
          ? <a href={lien} target="_blank" rel="noopener noreferrer" onClick={() => setOpened(true)} className={`${PRIMARY} w-full`}><MessageCircle className="w-4 h-4" /> Ouvrir WhatsApp</a>
          : <Erreur message={texte.trim() ? "Ce client n'a pas de numéro utilisable." : "Écrivez un message."} />}
      </div>
    </Fenetre>
  );
}
