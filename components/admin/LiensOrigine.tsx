"use client";

import { useState } from "react";
import { Copy, Share2 } from "lucide-react";
import { Champ } from "@/components/admin/Champ";
import Fenetre, { Erreur } from "@/components/admin/Fenetre";
import { INPUT, SECONDARY } from "@/components/admin/ui";
import { ORIGINES, RESEAUX } from "@/lib/origines";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://togolese.tg";

/** Same page of the site, with the name of the network: the orders it brings are counted there. */
function lien(page: string, reseau: string): string | null {
  try {
    const url = new URL(page.trim() || "/", SITE_URL);
    if (url.host !== new URL(SITE_URL).host) return null;
    url.searchParams.set("src", reseau);
    return url.toString();
  } catch { return null; }
}

export default function LiensOrigine() {
  const [open,   setOpen]   = useState(false);
  const [page,   setPage]   = useState("");
  const [copied, setCopied] = useState("");
  const [error,  setError]  = useState("");
  const valide = lien(page, "whatsapp") !== null;

  async function copier(reseau: string) {
    try { await navigator.clipboard.writeText(lien(page, reseau)!); setCopied(reseau); setError(""); }
    catch { setError("Copie impossible sur cet appareil."); }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={SECONDARY}><Share2 className="w-4 h-4" /> Liens à partager</button>
      {open && (
        <Fenetre title="Liens à partager" subtitle="Chaque commande garde le réseau d'où vient le client." onClose={() => setOpen(false)}>
          <div className="space-y-4">
            <Champ label="Page du site" detail="vide pour l'accueil">
              <input type="url" value={page} onChange={e => { setPage(e.target.value); setCopied(""); }} placeholder={`${SITE_URL}/products/…`} className={INPUT} />
            </Champ>
            {!valide ? <Erreur message="Collez l'adresse d'une page de votre site." /> : (
              <ul className="divide-y divide-slate-100 border-y border-slate-200">
                {RESEAUX.map(r => (
                  <li key={r} className="flex items-center justify-between gap-3 py-2.5">
                    <span className="min-w-0"><span className="block text-sm font-semibold text-slate-900">{ORIGINES[r]}</span><span className="block text-xs text-slate-600 break-all">{lien(page, r)}</span></span>
                    <button type="button" onClick={() => copier(r)} aria-label={`Copier le lien ${ORIGINES[r]}`} className={`${SECONDARY} shrink-0`}><Copy className="w-4 h-4" /> {copied === r ? "Copié" : "Copier"}</button>
                  </li>
                ))}
              </ul>
            )}
            {error && <Erreur message={error} />}
          </div>
        </Fenetre>
      )}
    </>
  );
}
