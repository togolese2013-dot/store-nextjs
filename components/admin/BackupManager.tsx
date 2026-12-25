"use client";

import { useCallback, useEffect, useState } from "react";
import { DatabaseBackup, Download, Loader2 } from "lucide-react";
import { Chargement, Erreur } from "@/components/admin/Fenetre";
import { CARD, PRIMARY } from "@/components/admin/ui";

interface Backup { filename: string; size: number; createdAt: string; auto: boolean }
interface Status { backups: Backup[]; heure: number; derniereNuit: string | null; copieExterne: string | null; erreur: { message: string } | null }

const taille = (bytes: number) => bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} Ko` : `${(bytes / 1024 / 1024).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Mo`;
const quand  = (iso: string) => new Date(iso).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" });
const vieux  = (iso: string | null, jours: number) => !iso || Date.now() - Date.parse(iso) > jours * 864e5;

export default function BackupManager() {
  const [status,  setStatus]  = useState<Status | null>(null);
  const [error,   setError]   = useState("");
  const [running, setRunning] = useState<string | null>(null); // file name, or "new"

  const load = useCallback(async () => {
    setError("");
    try {
      const res = await fetch("/api/admin/backups", { cache: "no-store" });
      if (!res.ok) throw new Error();
      setStatus(await res.json());
    } catch { setError("Les sauvegardes n'ont pas pu être chargées."); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function telecharger(filename: string | null) {
    setRunning(filename ?? "new"); setError("");
    try {
      const res = filename ? await fetch(`/api/admin/backups/${filename}`) : await fetch("/api/admin/backup", { method: "POST" });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error);
      const name = filename ?? res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "sauvegarde.sql.gz";
      const url  = URL.createObjectURL(await res.blob());
      Object.assign(document.createElement("a"), { href: url, download: name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      if (!filename) await load();
    } catch (err) { setError((err as Error).message || "Le téléchargement a échoué."); }
    setRunning(null);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900"><DatabaseBackup className="w-5 h-5" /> Sauvegardes</h2>
          <p className="mt-0.5 text-sm text-slate-600">Une copie de toutes les données chaque nuit à {status?.heure ?? 2} h, gardée 30 jours.</p>
        </div>
        <button type="button" onClick={() => telecharger(null)} disabled={running !== null} className={PRIMARY}>
          {running === "new" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />} Sauvegarder maintenant
        </button>
      </div>

      {error && <Erreur message={error} onRetry={status ? undefined : load} />}
      {!status ? !error && <Chargement /> : (
        <>
          {status.erreur && <Erreur message={`${status.erreur.message} Nouvel essai toutes les 10 minutes.`} />}
          <dl className={`${CARD} p-4 grid sm:grid-cols-2 gap-4 text-sm`}>
            {([["Dernière sauvegarde de nuit", status.derniereNuit, 2, "Aucune pour le moment"], ["Dernière copie hors du serveur", status.copieExterne, 7, "Aucune : tout est sur le même serveur"]] as const).map(([label, date, jours, vide]) => (
              <div key={label}>
                <dt className="text-slate-600">{label}</dt>
                <dd className={`font-semibold ${vieux(date, jours) ? "text-red-800" : "text-slate-900"}`}>{date ? quand(date) : vide}</dd>
              </div>
            ))}
          </dl>
          {status.backups.length > 0 && (
            <ul className={`${CARD} divide-y divide-slate-100`}>
              {status.backups.map(b => (
                <li key={b.filename} className="flex items-center justify-between gap-3 pl-4 pr-2 py-2 text-sm">
                  <span className="min-w-0"><span className="block font-medium text-slate-900">{quand(b.createdAt)}</span><span className="text-xs text-slate-600">{b.auto ? "Automatique" : "À la demande"}, {taille(b.size)}</span></span>
                  <button type="button" onClick={() => telecharger(b.filename)} disabled={running !== null} aria-label={`Télécharger la sauvegarde du ${quand(b.createdAt)}`}
                    className="w-11 h-11 shrink-0 inline-flex items-center justify-center rounded-[10px] text-emerald-800 hover:bg-emerald-100 transition-colors disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
                    {running === b.filename ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[13px] text-slate-600">Chaque fichier contient les données des clients : gardez-le en lieu sûr. Les téléchargements sont notés dans l&apos;historique.</p>
        </>
      )}
    </div>
  );
}
