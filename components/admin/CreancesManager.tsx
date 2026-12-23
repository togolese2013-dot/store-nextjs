"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CalendarClock, Check, History, Loader2, MessageCircle, Wallet, X } from "lucide-react";
import PageHeader from "@/components/admin/PageHeader";
import EcheancePicker, { dateInDays } from "@/components/admin/EcheancePicker";
import { useAdminSSE } from "@/components/admin/useAdminSSE";
import type { Creance, CreancesData, HistoriqueEntry, RelanceProposee } from "@/lib/creances";
import { formatPrice } from "@/lib/utils";

type Relance = Omit<RelanceProposee, "body_params"> & { lien: string | null };
type Data    = Omit<CreancesData, "relances"> & { relances: Relance[] };
type Onglet  = "retard" | "aujourdhui" | "avenir" | "sans";
type Dialog  =
  | { type: "encaisser" | "reporter" | "historique"; creance: Creance }
  | { type: "relancer"; relance: Relance };

const ONGLETS: { id: Onglet; label: string; vide: string; match: (c: Creance) => boolean }[] = [
  { id: "retard",     label: "En retard",     vide: "Aucune facture en retard.",         match: c => c.jours !== null && c.jours < 0 },
  { id: "aujourdhui", label: "Aujourd'hui",   vide: "Aucune échéance aujourd'hui.",      match: c => c.jours === 0 },
  { id: "avenir",     label: "À venir",       vide: "Aucune échéance à venir.",          match: c => c.jours !== null && c.jours > 0 },
  { id: "sans",       label: "Sans échéance", vide: "Toutes les factures ont une date.", match: c => c.jours === null },
];

const MODES = [
  { value: "especes",           label: "Espèces" },
  { value: "mix_by_yas",        label: "Mix by Yas" },
  { value: "moov_money",        label: "Moov Money" },
  { value: "virement_bancaire", label: "Virement bancaire" },
];

const RELANCE_STATUTS: Record<string, { label: string; color: string }> = {
  en_cours:   { label: "Envoi en cours",  color: "text-slate-500" },
  ouverte:    { label: "WhatsApp ouvert", color: "text-slate-500" },
  envoyee:    { label: "Envoyée",         color: "text-blue-700" },
  distribuee: { label: "Distribuée",      color: "text-blue-700" },
  lue:        { label: "Lue",             color: "text-emerald-700" },
  echouee:    { label: "Échouée",         color: "text-red-700" },
};

const fmtJour     = (d: string) => d.slice(0, 10).split("-").reverse().join("/");
const fmtDateTime = (d: string) => new Date(d).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

function echeanceLabel(c: Creance): { text: string; color: string } {
  if (c.jours === null) return { text: "À définir", color: "text-slate-500" };
  if (c.jours < 0)      return { text: `${-c.jours} j de retard`, color: "text-red-700" };
  if (c.jours === 0)    return { text: "Aujourd'hui", color: "text-amber-700" };
  return { text: `Dans ${c.jours} j`, color: "text-slate-500" };
}

async function request<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, body === undefined ? undefined : {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Erreur serveur.");
  return data as T;
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : "Erreur réseau, réessayez.");

export default function CreancesManager({ canCollect }: { canCollect: boolean }) {
  const [data,    setData]    = useState<Data | null>(null);
  const [error,   setError]   = useState("");
  const [onglet,  setOnglet]  = useState<Onglet | null>(null);
  const [dialog,  setDialog]  = useState<Dialog | null>(null);
  const [flash,   setFlash]   = useState("");
  const { subscribe } = useAdminSSE();

  const load = useCallback(async () => {
    try {
      setData(await request<Data>("/api/admin/creances"));
      setError("");
    } catch (err) {
      setError(messageOf(err));
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => subscribe(e => { if (e.type === "vente" || e.type === "creance") load(); }), [subscribe, load]);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(""), 3500);
    return () => clearTimeout(timer);
  }, [flash]);

  function finish(message: string) {
    setDialog(null);
    setFlash(message);
    load();
  }

  if (!data) {
    return error
      ? <ErrorBox message={error} onRetry={load} />
      : <div className="flex justify-center py-20"><Loader2 className="w-6 h-6 animate-spin text-slate-400" aria-label="Chargement" /></div>;
  }

  // Open on the first tab that has something to handle.
  const actif    = ONGLETS.find(o => o.id === onglet) ?? ONGLETS.find(o => data.creances.some(o.match)) ?? ONGLETS[0];
  const lignes   = data.creances.filter(actif.match);
  const aRelancer = data.relances.filter(r => r.a_faire);
  const relanceOf = (c: Creance) => data.relances.find(r => r.facture_ids.includes(c.id));

  const cartes = [
    { label: "Total dû",             value: data.totaux.du,            color: "text-slate-900" },
    { label: "En retard",            value: data.totaux.en_retard,     color: "text-red-700" },
    { label: "Échéance aujourd'hui", value: data.totaux.aujourdhui,    color: "text-amber-700" },
    { label: "Sans échéance",        value: data.totaux.sans_echeance, color: "text-slate-600" },
  ];

  return (
    <div className="space-y-5">
      <PageHeader title="Créances" subtitle={`${data.creances.length} factures à encaisser, ${data.totaux.clients} clients`} accent="amber" />

      {flash && (
        <p role="status" className="flex items-center gap-2 px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-sm font-semibold">
          <Check className="w-4 h-4 shrink-0" /> {flash}
        </p>
      )}
      {error && <ErrorBox message={error} onRetry={load} />}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {cartes.map(c => (
          <div key={c.label} className="bg-white rounded-2xl border border-slate-200 p-4">
            <p className="text-xs font-semibold text-slate-500">{c.label}</p>
            <p className={`mt-1 text-lg sm:text-xl font-bold tabular-nums ${c.color}`}>{formatPrice(c.value)}</p>
          </div>
        ))}
      </div>

      {aRelancer.length > 0 && (
        <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <h2 className="px-4 sm:px-6 py-4 font-bold text-slate-900 border-b border-slate-100">
            À relancer aujourd&apos;hui ({aRelancer.length})
          </h2>
          <ul className="divide-y divide-slate-100">
            {aRelancer.map(r => (
              <li key={r.facture_id} className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 truncate">{r.client_nom}</p>
                  <p className="text-sm text-slate-500">
                    <span className="tabular-nums">{formatPrice(r.montant)}</span>
                    {r.facture_ids.length > 1 && `, ${r.facture_ids.length} factures`}
                    {r.kind === "retard" ? ", en retard" : ", échéance proche"}
                  </p>
                </div>
                <button type="button" onClick={() => setDialog({ type: "relancer", relance: r })}
                  className="shrink-0 min-h-11 px-4 rounded-xl bg-emerald-800 hover:bg-emerald-700 text-white text-sm font-bold transition-colors">
                  Voir le message
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="grid grid-cols-2 sm:flex gap-1 p-2 border-b border-slate-100 sm:overflow-x-auto">
          {ONGLETS.map(o => (
            <button key={o.id} type="button" aria-pressed={o.id === actif.id} onClick={() => setOnglet(o.id)}
              className={`min-h-11 px-2 sm:px-4 rounded-xl text-sm font-semibold sm:whitespace-nowrap transition-colors ${
                o.id === actif.id ? "bg-amber-50 text-amber-800" : "text-slate-500 hover:bg-slate-50"
              }`}>
              {o.label} ({data.creances.filter(o.match).length})
            </button>
          ))}
        </div>

        {lignes.length === 0 ? (
          <p className="px-6 py-12 text-center text-sm text-slate-500">{actif.vide}</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {lignes.map(c => {
              const echeance = echeanceLabel(c);
              const relance  = relanceOf(c);
              const statut   = c.derniere_relance ? RELANCE_STATUTS[c.derniere_relance.statut] : null;
              return (
                <li key={c.id} className="px-4 sm:px-6 py-4 flex flex-col lg:flex-row lg:items-center gap-3">
                  <div className="flex-1 min-w-0 grid grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 truncate">{c.client_nom}</p>
                      <Link href={`/admin/ventes/${c.id}`} className="text-xs font-mono text-indigo-700 hover:underline">{c.reference}</Link>
                    </div>
                    <div className="text-right lg:text-left">
                      <p className="font-bold text-slate-900 tabular-nums">{formatPrice(c.reste)}</p>
                      <p className="text-xs text-slate-500 tabular-nums">sur {formatPrice(c.total)}</p>
                    </div>
                    <div className="col-span-2 lg:col-span-1 text-sm">
                      <p className={`font-semibold ${echeance.color}`}>{echeance.text}</p>
                      <p className="text-xs text-slate-500">
                        {c.date_echeance ? `Échéance ${fmtJour(c.date_echeance)}` : `Vente du ${fmtJour(c.date_vente)}`}
                      </p>
                      {statut && (
                        <p className={`text-xs ${statut.color}`}>
                          Relance du {fmtJour(c.derniere_relance!.date)} : {statut.label.toLowerCase()}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:flex gap-2 shrink-0">
                    {canCollect && (
                      <ActionButton icon={Wallet} label="Encaisser" primary onClick={() => setDialog({ type: "encaisser", creance: c })} />
                    )}
                    {relance && (
                      <ActionButton icon={MessageCircle} label={relance.deja_relance ? "Déjà relancé" : "Relancer"} disabled={relance.deja_relance}
                        onClick={() => setDialog({ type: "relancer", relance })} />
                    )}
                    <ActionButton icon={CalendarClock} label={c.date_echeance ? "Reporter" : "Fixer la date"} onClick={() => setDialog({ type: "reporter", creance: c })} />
                    <ActionButton icon={History} label="Historique" onClick={() => setDialog({ type: "historique", creance: c })} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {dialog?.type === "encaisser"  && <EncaisserDialog  creance={dialog.creance} onClose={() => setDialog(null)} onDone={finish} />}
      {dialog?.type === "reporter"   && <ReporterDialog   creance={dialog.creance} onClose={() => setDialog(null)} onDone={finish} />}
      {dialog?.type === "historique" && <HistoriqueDialog creance={dialog.creance} onClose={() => setDialog(null)} />}
      {dialog?.type === "relancer"   && <RelancerDialog   relance={dialog.relance} onClose={() => setDialog(null)} onDone={finish} />}
    </div>
  );
}

/* ─── Building blocks ─── */

function ActionButton({ icon: Icon, label, primary, disabled, onClick }: {
  icon: React.ElementType; label: string; primary?: boolean; disabled?: boolean; onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`flex items-center justify-center gap-1.5 min-h-11 px-3 rounded-xl text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
        primary ? "bg-amber-600 text-white hover:bg-amber-700" : "border border-slate-200 text-slate-700 hover:bg-slate-50"
      }`}>
      <Icon className="w-4 h-4" /> {label}
    </button>
  );
}

function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-center gap-2 px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm">
      <AlertTriangle className="w-4 h-4 shrink-0" />
      <span className="flex-1">{message}</span>
      {onRetry && <button type="button" onClick={onRetry} className="font-semibold underline">Réessayer</button>}
    </div>
  );
}

function DialogShell({ title, subtitle, onClose, children }: {
  title: string; subtitle: string; onClose: () => void; children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label={title}
        className="relative bg-white rounded-t-2xl sm:rounded-2xl shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-4 border-b border-slate-100">
          <div className="min-w-0">
            <h2 className="font-bold text-slate-900 text-lg">{title}</h2>
            <p className="text-sm text-slate-500 truncate">{subtitle}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fermer" className="p-2.5 -m-1 rounded-xl hover:bg-slate-100 text-slate-500"><X className="w-5 h-5" /></button>
        </div>
        <div className="px-5 py-5 space-y-4">{children}</div>
      </div>
    </div>
  );
}

function SubmitButton({ saving, children, disabled }: { saving: boolean; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button type="submit" disabled={saving || disabled}
      className="w-full flex items-center justify-center gap-2 min-h-12 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold disabled:opacity-50 transition-colors">
      {saving && <Loader2 className="w-4 h-4 animate-spin" />} {children}
    </button>
  );
}

/** Runs one save at a time and keeps its error on screen. */
function useSave() {
  const [saving, setSaving] = useState(false);
  const [error,  setError]  = useState("");
  async function save(action: () => Promise<void>) {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(messageOf(err));
      setSaving(false);
    }
  }
  return { saving, error, save };
}

/* ─── Dialogs ─── */

interface DialogProps { creance: Creance; onClose: () => void; onDone: (message: string) => void }

function EncaisserDialog({ creance, onClose, onDone }: DialogProps) {
  const [montant, setMontant] = useState(String(creance.reste));
  const [mode,    setMode]    = useState(MODES.some(m => m.value === creance.mode_paiement) ? creance.mode_paiement! : "especes");
  const { saving, error, save } = useSave();
  const valeur = Number(montant);
  const valide = valeur > 0 && valeur <= creance.reste;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    save(async () => {
      const { reste } = await request<{ reste: number }>(`/api/admin/creances/${creance.id}/paiement`, {
        montant: valeur, mode_paiement: mode, reste_attendu: creance.reste,
      });
      onDone(reste > 0 ? `Paiement enregistré, reste ${formatPrice(reste)}` : "Paiement enregistré, facture soldée");
    });
  }

  return (
    <DialogShell title="Encaisser" subtitle={`${creance.client_nom}, ${creance.reference}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <label className="block">
          <span className="block text-sm font-semibold text-slate-700 mb-1">Montant reçu (FCFA)</span>
          <input type="number" inputMode="numeric" min={1} max={creance.reste} value={montant} autoFocus
            onChange={e => setMontant(e.target.value)} style={{ fontSize: "16px" }}
            className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-amber-400 font-bold tabular-nums" />
          <span className="block mt-1 text-sm text-slate-500">
            {valide ? `Reste après paiement : ${formatPrice(creance.reste - valeur)}` : `Saisissez un montant entre 1 et ${formatPrice(creance.reste)}`}
          </span>
        </label>
        <label className="block">
          <span className="block text-sm font-semibold text-slate-700 mb-1">Mode de paiement</span>
          <select value={mode} onChange={e => setMode(e.target.value)} style={{ fontSize: "16px" }}
            className="w-full px-3 py-2.5 bg-white rounded-xl border border-slate-200 focus:outline-none focus:border-amber-400">
            {MODES.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </label>
        {error && <ErrorBox message={error} />}
        <SubmitButton saving={saving} disabled={!valide}>Encaisser {valide && formatPrice(valeur)}</SubmitButton>
      </form>
    </DialogShell>
  );
}

function ReporterDialog({ creance, onClose, onDone }: DialogProps) {
  const [date, setDate] = useState(dateInDays(7));
  const { saving, error, save } = useSave();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    save(async () => {
      await request(`/api/admin/creances/${creance.id}/echeance`, { date_echeance: date });
      onDone(`Échéance fixée au ${fmtJour(date)}`);
    });
  }

  return (
    <DialogShell title={creance.date_echeance ? "Reporter l'échéance" : "Fixer l'échéance"} subtitle={`${creance.client_nom}, ${formatPrice(creance.reste)}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        {creance.date_echeance && <p className="text-sm text-slate-500">Échéance actuelle : {fmtJour(creance.date_echeance)}</p>}
        <EcheancePicker value={date} onChange={setDate} />
        {error && <ErrorBox message={error} />}
        <SubmitButton saving={saving} disabled={!date}>Enregistrer</SubmitButton>
      </form>
    </DialogShell>
  );
}

function RelancerDialog({ relance, onClose, onDone }: { relance: Relance; onClose: () => void; onDone: (message: string) => void }) {
  const { saving, error, save } = useSave();

  const envoyer = (canal: "api" | "lien") => save(async () => {
    await request(`/api/admin/creances/${relance.facture_id}/relance`, { montant_attendu: relance.montant, canal });
    onDone(canal === "api" ? `Relance envoyée à ${relance.client_nom}` : `WhatsApp ouvert pour ${relance.client_nom}`);
  });
  const button = "w-full flex items-center justify-center gap-2 min-h-12 rounded-xl bg-emerald-800 hover:bg-emerald-700 text-white font-bold transition-colors";

  return (
    <DialogShell title="Relancer" subtitle={`${relance.client_nom}, ${relance.telephone}`} onClose={onClose}>
      <p className="whitespace-pre-wrap text-slate-800 bg-slate-50 border border-slate-200 rounded-xl p-4 leading-relaxed">{relance.message}</p>
      {error && <ErrorBox message={error} />}
      {relance.lien ? (
        <>
          {/* A real link: browsers block windows opened after an async call. */}
          <a href={relance.lien} target="_blank" rel="noopener noreferrer" onClick={() => envoyer("lien")} className={button}>
            <MessageCircle className="w-4 h-4" /> Ouvrir WhatsApp
          </a>
          <p className="text-sm text-slate-500">WhatsApp s&apos;ouvre avec ce message. À vous d&apos;appuyer sur Envoyer.</p>
        </>
      ) : (
        <button type="button" onClick={() => envoyer("api")} disabled={saving} className={`${button} disabled:opacity-50`}>
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <MessageCircle className="w-4 h-4" />} Envoyer la relance
        </button>
      )}
    </DialogShell>
  );
}

function HistoriqueDialog({ creance, onClose }: { creance: Creance; onClose: () => void }) {
  const [items, setItems] = useState<HistoriqueEntry[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    request<{ items: HistoriqueEntry[] }>(`/api/admin/creances/${creance.id}/historique`)
      .then(d => setItems(d.items))
      .catch(err => setError(messageOf(err)));
  }, [creance.id]);

  const titre = (h: HistoriqueEntry) => {
    if (h.type === "paiement") return `Paiement de ${formatPrice(h.montant ?? 0)}`;
    if (h.type === "report")   return "Échéance modifiée";
    return `Relance ${(RELANCE_STATUTS[h.statut ?? ""]?.label ?? "").toLowerCase()}`;
  };
  const detail = (h: HistoriqueEntry) =>
    h.type === "paiement" ? MODES.find(m => m.value === h.detail)?.label ?? h.detail : h.detail;

  return (
    <DialogShell title="Historique" subtitle={`${creance.client_nom}, ${creance.reference}`} onClose={onClose}>
      {error && <ErrorBox message={error} />}
      {!items && !error && <Loader2 className="w-5 h-5 animate-spin text-slate-400 mx-auto" aria-label="Chargement" />}
      {items?.length === 0 && <p className="text-sm text-slate-500">Aucun paiement ni relance pour cette facture.</p>}
      {items && items.length > 0 && (
        <ol className="divide-y divide-slate-100">
          {items.map((h, i) => (
            <li key={i} className="py-3 first:pt-0 last:pb-0">
              <p className="font-semibold text-slate-900 text-sm">{titre(h)}</p>
              {detail(h) && <p className="text-sm text-slate-600 mt-0.5">{detail(h)}</p>}
              <p className="text-xs text-slate-500 mt-0.5">{fmtDateTime(h.date)}{h.auteur && `, ${h.auteur}`}</p>
            </li>
          ))}
        </ol>
      )}
    </DialogShell>
  );
}
