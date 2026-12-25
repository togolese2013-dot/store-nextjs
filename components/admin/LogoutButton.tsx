"use client";

import { useState } from "react";
import { Loader2, LogOut } from "lucide-react";
import { quitterAppareil } from "@/lib/notifications-appareil";
import { effacerPage } from "@/lib/page-hors-ligne";

export default function LogoutButton() {
  const [busy,  setBusy]  = useState(false);
  const [error, setError] = useState(false);

  async function logout() {
    setBusy(true); setError(false);
    try {
      await quitterAppareil(); // while still signed in
      const res = await fetch("/api/admin/auth/logout", { method: "POST", credentials: "include" });
      if (!res.ok) throw new Error(`Logout failed: ${res.status}`);
      await effacerPage();
      window.location.href = "/admin/login";
    } catch {
      // Devices are shared: never let someone believe the session is closed when it is not
      setError(true);
      setBusy(false);
    }
  }

  const Icon = busy ? Loader2 : LogOut;

  return (
    <>
      <button
        type="button" onClick={logout} disabled={busy}
        className="h-11 px-3 inline-flex items-center gap-2 rounded-[10px] text-sm font-semibold text-red-700 hover:bg-red-50 transition-colors disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-700"
      >
        <Icon className={`w-[18px] h-[18px] ${busy ? "animate-spin" : ""}`} aria-hidden="true" />
        {busy ? "Déconnexion…" : "Se déconnecter"}
      </button>
      {error && (
        <p role="alert" className="basis-full text-center text-sm text-red-700">
          Déconnexion impossible. Vérifiez votre connexion et réessayez.
        </p>
      )}
    </>
  );
}
