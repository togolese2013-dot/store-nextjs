"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertCircle, Eye, EyeOff, Loader2 } from "lucide-react";
import { effacerPage } from "@/lib/page-hors-ligne";
import { LABEL, PRIMARY, SECONDARY } from "@/components/admin/ui";

const HOME = "/admin";
/** Private areas the middleware can send back to this page */
const ALLOWED_PATHS = /^\/(admin|livreur|change-password)(\/|$)/;

/** 16px on phones: below that, iOS zooms on the page when the field takes the focus */
const FIELD = "h-12 w-full px-3.5 rounded-[10px] border border-slate-300 bg-white text-base sm:text-sm text-slate-900 focus:outline-none focus:border-emerald-700 focus:ring-1 focus:ring-emerald-700";

/** Keeps the redirect inside the site: a crafted link must not lead to another site or run a script */
function safeRedirect(raw: string | null): string {
  if (!raw) return HOME;
  try {
    const url = new URL(raw, window.location.origin);
    const allowed = url.origin === window.location.origin
      && ALLOWED_PATHS.test(url.pathname)
      && !url.pathname.startsWith("/admin/login");
    return allowed ? url.pathname + url.search : HOME;
  } catch {
    return HOME;
  }
}

const PASSAGE = "connexion_passee", PASSAGE_MS = 10_000;

/** Opened from its icon on the home screen, not in a browser tab */
const depuisIcone = () => window.matchMedia("(display-mode: standalone)").matches
  || (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** Sent on a moment ago and back here: stay, rather than go round in circles */
function dejaPasse(): boolean {
  try {
    if (Date.now() - Number(sessionStorage.getItem(PASSAGE)) < PASSAGE_MS) return true;
    sessionStorage.setItem(PASSAGE, String(Date.now()));
    return false;
  } catch { return true; }
}

export default function AdminLoginPage() {
  const params = useSearchParams();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPw,   setShowPw]   = useState(false);
  const [loading,  setLoading]  = useState(false);
  const [error,    setError]    = useState("");
  /** Asked after the password, for the accounts with double authentication */
  const [codeStep, setCodeStep] = useState(false);
  const [code,     setCode]     = useState("");
  const [remember, setRemember] = useState(true);

  // The icon of an iPhone may start here, even for someone still signed in
  useEffect(() => {
    if (!depuisIcone()) return;
    const controller = new AbortController();
    fetch("/api/admin/auth/me", { cache: "no-store", signal: controller.signal })
      .then(res => { if (res.ok && !dejaPasse()) window.location.replace(safeRedirect(params.get("redirect"))); })
      .catch(() => { /* the form is there */ });
    return () => controller.abort();
  }, [params]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(""); setLoading(true);
    try {
      const res  = await fetch(codeStep ? "/api/admin/auth/login/code" : "/api/admin/auth/login", {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body:    JSON.stringify(codeStep ? { code, reconnaitre: remember } : { username, password }),
      });
      const contentType = res.headers.get("content-type") ?? "";
      const data = contentType.includes("application/json")
        ? await res.json()
        : { error: "Service indisponible. Réessayez dans un instant." };
      if (!res.ok) {
        setError(data.error || "Identifiants incorrects");
        if (data.recommencer) setCodeStep(false);
        setLoading(false);
        return;
      }
      if (data.code_requis) {
        setCodeStep(true); setCode(""); setPassword(""); setLoading(false);
        return;
      }
      await effacerPage(); // kept by the previous account of this device
      const isLivreur = (data.role === "staff" && data.poste === "Livreur") || data.role === "livreur";
      // The button stays busy until the next page replaces this one
      window.location.href = isLivreur ? "/livreur" : safeRedirect(params.get("redirect"));
    } catch {
      setError("Impossible de se connecter. Vérifiez votre connexion.");
      setLoading(false);
    }
  }

  return (
    <main className="min-h-dvh flex items-center justify-center bg-white sm:bg-surface-3 sm:p-6">
      <div className="w-full max-w-[420px] px-6 py-12 sm:p-9 bg-white sm:rounded-2xl sm:border sm:border-slate-200 sm:shadow-sm">
        <h1 className="font-display font-bold text-2xl text-slate-900">Se connecter</h1>
        <p className="mt-1 mb-7 text-sm text-slate-600">Accéder à l&apos;administration</p>

        {error && (
          <div role="alert" className="mb-5 flex items-start gap-2.5 px-3.5 py-3 rounded-[10px] bg-red-50 text-red-800 text-sm">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          {codeStep ? <>
            <div>
              <label htmlFor="code" className={LABEL}>Code à 6 chiffres</label>
              <input
                id="code" value={code} onChange={e => setCode(e.target.value)}
                required autoFocus autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} maxLength={20}
                className={FIELD}
              />
              <p className="mt-1.5 text-xs text-slate-600">Dans votre application d&apos;authentification, ou un code de secours.</p>
            </div>
            <label className="flex items-center gap-3 min-h-11 text-sm text-slate-700">
              <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} className="w-5 h-5 accent-emerald-700" />
              Ne plus demander sur cet appareil pendant 30 jours
            </label>
          </> : <>
          <div>
            <label htmlFor="username" className={LABEL}>Nom d&apos;utilisateur</label>
            <input
              id="username" type="text" value={username} onChange={e => setUsername(e.target.value)}
              required autoFocus autoComplete="username" autoCapitalize="none" spellCheck={false}
              className={FIELD}
            />
          </div>

          <div>
            <label htmlFor="password" className={LABEL}>Mot de passe</label>
            <div className="relative">
              <input
                id="password" type={showPw ? "text" : "password"}
                value={password} onChange={e => setPassword(e.target.value)}
                required autoComplete="current-password"
                className={`${FIELD} pr-12`}
              />
              <button
                type="button" onClick={() => setShowPw(!showPw)}
                aria-label={showPw ? "Masquer le mot de passe" : "Afficher le mot de passe"}
                className="absolute right-0.5 top-0.5 w-11 h-11 flex items-center justify-center rounded-[10px] text-slate-500 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
              >
                {showPw ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
              </button>
            </div>
          </div>

          </>}

          <button type="submit" disabled={loading} className={`${PRIMARY} w-full`}>
            {loading && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
            {loading ? "Connexion en cours…" : codeStep ? "Valider" : "Se connecter"}
          </button>
          {codeStep && (
            <button type="button" onClick={() => { setCodeStep(false); setError(""); }} className={`${SECONDARY} w-full`}>Retour</button>
          )}
        </form>

        <p className="mt-6 text-center text-sm text-slate-600">
          {codeStep ? "Téléphone perdu ? Un super administrateur peut réinitialiser votre accès." : <>Mot de passe oublié ? Contactez l&apos;administrateur.</>}
        </p>
      </div>
    </main>
  );
}
