"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CloudOff, Loader2 } from "lucide-react";
import { Flash } from "@/components/admin/Fenetre";
import { PRIMARY, SECONDARY } from "@/components/admin/ui";
import { AMBER, RED, Tag } from "@/components/admin/VentesTable";
import { formatPrice } from "@/lib/utils";
import { numeroProvisoire } from "@/lib/ventes-regles";
import { envoyerVentes, lireVentes, retirerVente, suivreVentes, type VenteGardee } from "@/lib/ventes-hors-ligne";

const RETRY_MS = 60_000;

/** On every page of the shop: sales kept on this device, sent as soon as the internet is back. */
export default function VentesHorsLigne({ vendeur, canSell }: { vendeur: string; canSell: boolean }) {
  const [ventes,   setVentes]   = useState<VenteGardee[]>([]);
  const [offline,  setOffline]  = useState(false);
  const [sending,  setSending]  = useState(false);
  const [message,  setMessage]  = useState("");
  const [flash,    setFlash]    = useState("");
  const [deleting, setDeleting] = useState(""); // asks once more before deleting

  const send = useCallback(async () => {
    if (!lireVentes().some(v => v.vendeur === vendeur && !v.erreur)) return;
    setSending(true);
    const { envoyees, message: stopped } = await envoyerVentes(vendeur);
    setSending(false);
    setMessage(stopped);
    if (envoyees > 0) {
      setFlash(envoyees > 1 ? `${envoyees} ventes envoyées ✓` : "Vente envoyée ✓");
      setTimeout(() => setFlash(""), 3500);
    }
  }, [vendeur]);

  useEffect(() => {
    const refresh = () => setVentes(lireVentes());
    const network = () => { setOffline(!navigator.onLine); if (navigator.onLine) send(); };
    refresh(); network();
    const unsubscribe = suivreVentes(refresh);
    window.addEventListener("online", network);
    window.addEventListener("offline", network);
    // "online" only tells about the Wi-Fi, not about the internet behind it
    const timer = setInterval(send, RETRY_MS);
    return () => {
      unsubscribe(); clearInterval(timer);
      window.removeEventListener("online", network); window.removeEventListener("offline", network);
    };
  }, [send]);

  const miennes = ventes.filter(v => v.vendeur === vendeur);
  const autres  = ventes.length - miennes.length;
  if (ventes.length === 0 && !(offline && canSell)) return <Flash message={flash} />;

  return (
    <>
      <Flash message={flash} />
      <section aria-label="Ventes sans internet" className="mb-4 max-w-6xl p-4 rounded-[12px] bg-amber-100 text-amber-800 text-sm">
        <div className="flex items-start gap-2.5">
          <CloudOff className="w-5 h-5 shrink-0" />
          <div>
            <p className="font-bold">{offline ? "Pas de connexion" : miennes.some(v => v.erreur) ? "Ventes à vérifier" : "Ventes à envoyer"}</p>
            <p>{offline ? "Vous pouvez continuer à vendre : les ventes payées sont gardées sur cet appareil." : "Ces ventes ont été faites sans internet."}</p>
            {autres > 0 && <p className="mt-1">{autres} vente{autres > 1 ? "s" : ""} d&apos;un autre compte : {autres > 1 ? "elles partiront" : "elle partira"} quand ce vendeur se reconnectera ici.</p>}
          </div>
        </div>
        {miennes.length > 0 && (
          <ul className="mt-3 space-y-2">
            {miennes.map(v => {
              const { cle, client_nom, total } = v.payload;
              return (
                <li key={cle} className="p-3 rounded-[10px] bg-white text-slate-900">
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <span className="min-w-0 font-semibold break-words">{client_nom}</span>
                    <span className="font-semibold tabular-nums">{formatPrice(total)}</span>
                  </div>
                  <p className="text-[13px] text-slate-600">{numeroProvisoire(cle)}, {new Date(v.date).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</p>
                  <div className="mt-1.5"><Tag label={v.erreur ? "À vérifier" : "À envoyer"} color={v.erreur ? RED : AMBER} /></div>
                  {v.erreur && (
                    <>
                      <p className="mt-1.5 text-red-800">{v.erreur}</p>
                      <div className="mt-2.5 flex gap-2">
                        <Link href={`/admin/ventes/nouvelle?hors_ligne=${cle}`} className={PRIMARY}>Corriger</Link>
                        <button type="button" onClick={() => (deleting === cle ? retirerVente(cle) : setDeleting(cle))} className={`${SECONDARY} ${deleting === cle ? "!bg-red-100 !text-red-800" : ""}`}>
                          {deleting === cle ? "Confirmer la suppression" : "Supprimer"}
                        </button>
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {message && <p role="status" className="mt-3 font-semibold">{message}</p>}
        {miennes.some(v => !v.erreur) && (
          <button type="button" onClick={send} disabled={sending} className={`${PRIMARY} mt-3`}>
            {sending && <Loader2 className="w-4 h-4 animate-spin" />} Envoyer maintenant
          </button>
        )}
      </section>
    </>
  );
}
