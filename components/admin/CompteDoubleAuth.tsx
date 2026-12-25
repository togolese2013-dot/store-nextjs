"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Copy, ShieldCheck } from "lucide-react";
import { Champ, Partie } from "@/components/admin/Champ";
import Fenetre, { Boutons, Chargement, Erreur, Flash } from "@/components/admin/Fenetre";
import { CARD, INPUT, PRIMARY, SECONDARY } from "@/components/admin/ui";
import type { EtatDoubleAuth } from "@/lib/double-auth";
import { qrImage } from "@/lib/qr-image";
import { sendJson } from "@/lib/send-json";

const API = "/api/admin/compte/double-auth";
type Etape = "activer" | "codes" | "desactiver";

const TITRES: Record<Etape, string> = { activer: "Activer la double authentification", codes: "Nouveaux codes de secours", desactiver: "Désactiver la double authentification" };

/** Six-digit code asked at the sign-in, on top of the password. */
export default function CompteDoubleAuth() {
  const [etat,  setEtat]  = useState<(EtatDoubleAuth & { peutCouper: boolean }) | null>(null);
  const [etape, setEtape] = useState<Etape | null>(null);
  const [error, setError] = useState("");
  const [flash, setFlash] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const res  = await fetch(API, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      setEtat(body);
    } catch (err) {
      setError((err as Error).message || "La double authentification n'a pas pu être chargée.");
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(""), 3000);
    return () => clearTimeout(timer);
  }, [flash]);

  if (!etat) return error ? <Erreur message={error} onRetry={load} /> : <Chargement />;

  return (
    <div className={`${CARD} p-5`}>
      <Flash message={flash} />
      <Partie title="Double authentification" detail="Un code de votre téléphone, demandé après le mot de passe.">
        {etat.active ? (
          <>
            <p className="text-sm font-semibold text-emerald-800">Active</p>
            <p className={`text-sm ${etat.codes <= 2 ? "font-semibold text-amber-800" : "text-slate-600"}`}>
              {etat.codes === 0 ? "Plus aucun code de secours : créez-en de nouveaux." : `Codes de secours restants : ${etat.codes}`}
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setEtape("codes")} className={SECONDARY}>Nouveaux codes de secours</button>
              {etat.peutCouper && <button type="button" onClick={() => setEtape("desactiver")} className={SECONDARY}>Désactiver</button>}
            </div>
          </>
        ) : (
          <>
            {!etat.peutCouper && <p className="text-sm text-slate-600">Pour un administrateur, elle reste active une fois activée.</p>}
            <button type="button" onClick={() => setEtape("activer")} className={PRIMARY}><ShieldCheck className="w-4 h-4" /> Activer</button>
          </>
        )}
      </Partie>
      {etape && <Etapes etape={etape} onClose={message => { setEtape(null); if (message) setFlash(message); load(); }} />}
    </div>
  );
}

function Etapes({ etape, onClose }: { etape: Etape; onClose: (message?: string) => void }) {
  const [motDePasse, setMotDePasse] = useState("");
  const [cle,    setCle]    = useState<{ secret: string; adresse: string } | null>(null);
  const [code,   setCode]   = useState("");
  const [codes,  setCodes]  = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error,  setError]  = useState("");
  const [copie,  setCopie]  = useState(false);
  const image = useMemo(() => cle && qrImage(cle.adresse), [cle]);
  const demandeMotDePasse = etape === "activer" && !cle;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true); setError("");
    const { error: failure, data } = demandeMotDePasse ? await sendJson(`${API}/preparer`, "POST", { motDePasse })
      : etape === "desactiver" ? await sendJson(API, "DELETE", { code }) : await sendJson(`${API}/activer`, "POST", { code });
    setSaving(false);
    if (failure) return setError(failure);
    if (demandeMotDePasse) { setMotDePasse(""); setCle(data as unknown as { secret: string; adresse: string }); }
    else if (etape === "desactiver") onClose("Double authentification désactivée");
    else setCodes(data.codes as string[]);
  }

  if (codes) return (
    <Fenetre title="Codes de secours" subtitle="Gardez-les en lieu sûr, hors de ce téléphone." stay onClose={() => onClose()}>
      <div className="space-y-4">
        <p className="text-sm text-slate-600">Sans votre téléphone, un de ces codes ouvre votre compte. Chacun sert une seule fois. Ils ne seront plus affichés.</p>
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-sm text-slate-900">
          {codes.map(c => <li key={c} className="px-3 py-2 rounded-[10px] bg-slate-100 text-center">{c}</li>)}
        </ul>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => onClose("Double authentification active")} className={`${PRIMARY} flex-1`}>Je les ai notés</button>
          <button type="button" className={SECONDARY}
            onClick={() => navigator.clipboard.writeText(codes.join("\n")).then(() => setCopie(true), () => setError("Copie impossible : notez-les."))}>
            <Copy className="w-4 h-4" /> {copie ? "Copiés" : "Copier"}
          </button>
        </div>
        {error && <Erreur message={error} />}
      </div>
    </Fenetre>
  );

  return (
    <Fenetre title={TITRES[etape]} busy={saving} stay={Boolean(cle)} onClose={() => onClose()}>
      <form onSubmit={submit} className="space-y-4">
        {demandeMotDePasse ? (
          <Champ label="Votre mot de passe">
            <input type="password" value={motDePasse} onChange={e => setMotDePasse(e.target.value)} required autoFocus autoComplete="current-password" className={INPUT} />
          </Champ>
        ) : (
          <>
            {cle && (
              <div className="space-y-3 text-sm text-slate-600">
                <p>Ouvrez Google Authenticator (ou une application semblable), ajoutez un compte et scannez ce code.</p>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={image!} alt="Code QR à scanner" width={200} height={200} className="mx-auto" />
                <p>Sur ce même téléphone, entrez plutôt cette clé : <b className="font-mono text-slate-900 break-all select-all">{cle.secret.match(/.{1,4}/g)!.join(" ")}</b></p>
              </div>
            )}
            <Champ label="Code à 6 chiffres de l'application">
              <input value={code} onChange={e => setCode(e.target.value)} required autoFocus={!cle} inputMode={etape === "desactiver" ? "text" : "numeric"}
                autoComplete="one-time-code" maxLength={20} className={INPUT} />
            </Champ>
          </>
        )}
        {error && <Erreur message={error} />}
        <Boutons label={demandeMotDePasse ? "Continuer" : etape === "desactiver" ? "Désactiver" : "Valider"} danger={etape === "desactiver"} saving={saving} closeLabel="Annuler" onClose={() => onClose()} />
      </form>
    </Fenetre>
  );
}
