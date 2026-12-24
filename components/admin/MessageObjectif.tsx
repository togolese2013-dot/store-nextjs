"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2 } from "lucide-react";
import Fenetre, { Erreur } from "@/components/admin/Fenetre";
import { PRIMARY, SECONDARY } from "@/components/admin/ui";
import type { MessageObjectif as Message } from "@/lib/objectifs";
import { formatPrice } from "@/lib/utils";

/** Tells a seller about a new goal, on any page, until they answer "J'ai compris". */
export default function MessageObjectif({ canOpen }: { canOpen: boolean }) {
  const router = useRouter();
  const [message, setMessage] = useState<Message | null>(null);
  const [saving,  setSaving]  = useState(false);
  const [error,   setError]   = useState("");
  const closed = useRef(false); // closed without an answer: back at the next opening

  useEffect(() => {
    async function load() {
      if (closed.current) return;
      const res = await fetch("/api/admin/ventes/objectifs/message").catch(() => null);
      if (!res?.ok) return;
      const data = await res.json().catch(() => null);
      if (data && !closed.current) setMessage(data.message);
    }
    load();
    // On a phone the admin often stays open in the background
    const onVisible = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  if (!message) return null;

  function close() {
    closed.current = true;
    setMessage(null);
  }

  async function confirm() {
    if (saving || !message) return;
    setSaving(true); setError("");
    const { depuis, objectif, taux } = message;
    const res = await fetch("/api/admin/ventes/objectifs/message/vu", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ depuis, objectif, taux }),
    }).catch(() => null);
    if (res?.ok) setMessage(null);
    else setError(res ? "Erreur serveur, réessayez." : "Pas de connexion, réessayez.");
    setSaving(false);
  }

  const label = new Date(`${message.mois}-15`).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
  const de    = /^[ao]/.test(label) ? "d'" : "de "; // avril, août, octobre

  return (
    <Fenetre title={`Votre objectif ${de}${label}`} busy={saving} onClose={close}>
      <div className="space-y-4">
        <div>
          <p className="text-2xl font-bold text-emerald-800 tabular-nums">{formatPrice(message.objectif)}</p>
          <p className="mt-0.5 text-sm text-slate-600">
            de ventes{message.taux > 0 && `, commission ${message.taux.toLocaleString("fr-FR")} %`}
          </p>
        </div>
        {error && <Erreur message={error} />}
        <div className="flex flex-col sm:flex-row gap-2">
          <button type="button" onClick={confirm} disabled={saving} className={`${PRIMARY} sm:flex-1`}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} J&apos;ai compris
          </button>
          {canOpen && (
            <button type="button" onClick={() => { close(); router.push("/admin/objectifs"); }} disabled={saving} className={SECONDARY}>
              Voir mes objectifs
            </button>
          )}
        </div>
      </div>
    </Fenetre>
  );
}
