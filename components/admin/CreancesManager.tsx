"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CalendarClock, History, Loader2, MessageCircle, Wallet } from "lucide-react";
import PageHeader from "@/components/admin/PageHeader";
import EcheancePicker, { dateInDays } from "@/components/admin/EcheancePicker";
import Fenetre, { Boutons, Chargement, Erreur, Flash } from "@/components/admin/Fenetre";
import TabBar from "@/components/admin/TabBar";
import { CARD, INPUT, LABEL, PRIMARY, SECONDARY, choice } from "@/components/admin/ui";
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
  { value: "virement_bancaire", label: "Virement" },
];

const RELANCE_STATUTS: Record<string, { label: string; color: string }> = {
  en_cours:   { label: "Envoi en cours",  color: "text-slate-600" },
  ouverte:    { label: "WhatsApp ouvert", color: "text-slate-600" },
  envoyee:    { label: "Envoyée",         color: "text-slate-600" },
  distribuee: { label: "Distribuée",      color: "text-slate-600" },
  lue:        { label: "Lue",             color: "text-emerald-700" },
  echouee:    { label: "Échouée",         color: "text-red-700" },
};

const fmtJour     = (d: string) => d.slice(0, 10).split("-").reverse().join("/");
const fmtDateTime = (d: string) => new Date(d).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

function echeanceLabel(c: Creance): { text: string; color: string } {
  if (c.jours === null) return { text: "À définir", color: "text-slate-600" };
  if (c.jours < 0)      return { text: `${-c.jours} j de retard`, color: "text-red-700" };
  if (c.jours === 0)    return { text: "Aujourd'hui", color: "text-amber-800" };
  return { text: `Dans ${c.jours} j`, color: "text-slate-600" };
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
      ? <Erreur message={error} onRetry={load} />
      : <Chargement />;
  }

  // Open on the first tab that has something to handle.
  const actif    = ONGLETS.find(o => o.id === onglet) ?? ONGLETS.find(o => data.creances.some(o.match)) ?? ONGLETS[0];
  const lignes   = data.creances.filter(actif.match);
  const aRelancer = data.relances.filter(r => r.a_faire);
  const relanceOf = (c: Creance) => data.relances.find(r => r.facture_ids.includes(c.id));

  const cartes = [
    { label: "En retard",            value: data.totaux.en_retard,     color: "text-red-700" },
    { label: "Échéance aujourd'hui", value: data.totaux.aujourdhui,    color: "text-amber-800" },
    { label: "Sans échéance",        value: data.totaux.sans_echeance, color: "text-slate-900" },
  ];

  return (
    <div className="space-y-5">
      <PageHeader title="Créances" />

      <Flash message={flash} />
      {error && <Erreur message={error} onRetry={load} />}

      <div className="grid grid-cols-2 lg:grid-cols-[1.3fr_1fr_1fr_1fr] gap-2 sm:gap-3">
        <div className="max-lg:col-span-2 p-4 sm:p-5 rounded-[12px] bg-emerald-800 text-white">
          <p className="text-sm text-emerald-100">Total dû</p>
          <p className="mt-0.5 text-3xl font-bold tabular-nums whitespace-nowrap">{formatPrice(data.totaux.du)}</p>
          <p className="mt-1 text-xs text-emerald-100">{data.creances.length} factures à encaisser, {data.totaux.clients} clients</p>
        </div>
        {cartes.map((c, i) => (
          <div key={c.label} className={`${CARD} min-w-0 p-3 sm:p-4 ${i === 2 ? "max-lg:col-span-2" : ""}`}>
            <p className="text-xs font-medium text-slate-600">{c.label}</p>
            <p className={`mt-1 text-base sm:text-xl font-bold tabular-nums whitespace-nowrap ${c.color}`}>{formatPrice(c.value)}</p>
          </div>
        ))}
      </div>

      {aRelancer.length > 0 && (
        <section className={CARD}>
          <h2 className="px-4 sm:px-5 pt-4 pb-1 font-bold text-slate-900">À relancer aujourd&apos;hui ({aRelancer.length})</h2>
          <ul className="divide-y divide-slate-100">
            {aRelancer.map(r => (
              <li key={r.facture_id} className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 break-words leading-snug">{r.client_nom}</p>
                  <p className="text-sm text-slate-600">
                    <span className="tabular-nums">{formatPrice(r.montant)}</span>
                    {r.facture_ids.length > 1 && `, ${r.facture_ids.length} factures`}
                    {r.kind === "retard" ? ", en retard" : ", échéance proche"}
                  </p>
                </div>
                <button type="button" onClick={() => setDialog({ type: "relancer", relance: r })} className={`${SECONDARY} shrink-0`}>Voir le message</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-3">
        <TabBar tabs={ONGLETS.map(o => ({ key: o.id, label: o.label, count: data.creances.filter(o.match).length }))} active={actif.id} onChange={k => setOnglet(k as Onglet)} />

        {lignes.length === 0 ? (
          <p className={`${CARD} px-6 py-12 text-center text-sm text-slate-600`}>{actif.vide}</p>
        ) : (
          <ul className="max-lg:space-y-2 lg:bg-white lg:rounded-[12px] lg:shadow-sm lg:divide-y lg:divide-slate-100">
            {lignes.map(c => {
              const echeance = echeanceLabel(c);
              const relance  = relanceOf(c);
              const statut   = c.derniere_relance ? RELANCE_STATUTS[c.derniere_relance.statut] : null;
              return (
                <li key={c.id} className="p-3.5 lg:px-5 lg:py-4 flex flex-col lg:flex-row lg:items-center gap-3 max-lg:bg-white max-lg:rounded-[12px] max-lg:shadow-sm">
                  <div className="flex-1 min-w-0 grid grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1.3fr)_minmax(max-content,.8fr)_minmax(0,1fr)] gap-x-4 gap-y-1">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 break-words leading-snug">{c.client_nom}</p>
                      <Link href={`/admin/ventes/${c.id}`} className="text-[13px] text-slate-600 underline underline-offset-2 hover:text-slate-900">{c.reference}</Link>
                    </div>
                    <div className="text-right lg:text-left">
                      <p className="max-lg:text-lg font-bold text-slate-900 tabular-nums whitespace-nowrap">{formatPrice(c.reste)}</p>
                      <p className="text-[13px] text-slate-600 tabular-nums whitespace-nowrap">sur {formatPrice(c.total)}</p>
                    </div>
                    <div className="col-span-2 lg:col-span-1 text-sm">
                      <p className={`font-semibold ${echeance.color}`}>{echeance.text}</p>
                      <p className="text-[13px] text-slate-600">
                        {c.date_echeance ? `Échéance ${fmtJour(c.date_echeance)}` : `Vente du ${fmtJour(c.date_vente)}`}
                      </p>
                      {statut && (
                        <p className={`text-[13px] ${statut.color}`}>
                          Relance du {fmtJour(c.derniere_relance!.date)} : {statut.label.toLowerCase()}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:max-lg:flex 2xl:flex gap-2 shrink-0">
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
    <button type="button" onClick={onClick} disabled={disabled} className={`${primary ? PRIMARY : SECONDARY} px-3`}>
      <Icon className="w-4 h-4" /> {label}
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
    <Fenetre busy={saving} title="Encaisser" subtitle={`${creance.client_nom}, ${creance.reference}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <label className={LABEL}>
          Montant reçu (FCFA)
          <input type="number" inputMode="numeric" min={1} max={creance.reste} value={montant} autoFocus onChange={e => setMontant(e.target.value)} className={`${INPUT} mt-1.5 font-bold tabular-nums`} />
          <span className="block mt-1.5 text-sm font-normal text-slate-600">
            {valide ? `Reste après paiement : ${formatPrice(creance.reste - valeur)}` : `Saisissez un montant entre 1 et ${formatPrice(creance.reste)}`}
          </span>
        </label>
        <div>
          <p className={LABEL}>Mode de paiement</p>
          <div className="grid grid-cols-2 gap-2">
            {MODES.map(m => (
              <button key={m.value} type="button" aria-pressed={mode === m.value} onClick={() => setMode(m.value)} className={`${choice(mode === m.value)} px-2`}>{m.label}</button>
            ))}
          </div>
        </div>
        {error && <Erreur message={error} />}
        <Boutons label={valide ? `Encaisser ${formatPrice(valeur)}` : "Encaisser"} saving={saving} disabled={!valide} onClose={onClose} />
      </form>
    </Fenetre>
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
    <Fenetre busy={saving} title={creance.date_echeance ? "Reporter l'échéance" : "Fixer l'échéance"} subtitle={`${creance.client_nom}, ${formatPrice(creance.reste)}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        {creance.date_echeance && <p className="text-sm text-slate-600">Échéance actuelle : {fmtJour(creance.date_echeance)}</p>}
        <EcheancePicker value={date} onChange={setDate} />
        {error && <Erreur message={error} />}
        <Boutons label="Enregistrer" saving={saving} disabled={!date} onClose={onClose} />
      </form>
    </Fenetre>
  );
}

function RelancerDialog({ relance, onClose, onDone }: { relance: Relance; onClose: () => void; onDone: (message: string) => void }) {
  const { saving, error, save } = useSave();

  const envoyer = (canal: "api" | "lien") => save(async () => {
    await request(`/api/admin/creances/${relance.facture_id}/relance`, { montant_attendu: relance.montant, canal });
    onDone(canal === "api" ? `Relance envoyée à ${relance.client_nom}` : `WhatsApp ouvert pour ${relance.client_nom}`);
  });

  return (
    <Fenetre title="Relancer" subtitle={`${relance.client_nom}, ${relance.telephone}`} onClose={onClose}>
      <div className="space-y-4">
      <p className="whitespace-pre-wrap text-slate-800 bg-slate-100 rounded-[10px] p-4 leading-relaxed break-words">{relance.message}</p>
      {error && <Erreur message={error} />}
      {relance.lien ? (
        <>
          {/* A real link: browsers block windows opened after an async call. */}
          <a href={relance.lien} target="_blank" rel="noopener noreferrer" onClick={() => envoyer("lien")} className={`${PRIMARY} w-full`}>
            <MessageCircle className="w-4 h-4" /> Ouvrir WhatsApp
          </a>
          <p className="text-sm text-slate-600">WhatsApp s&apos;ouvre avec ce message. À vous d&apos;appuyer sur Envoyer.</p>
        </>
      ) : (
        <button type="button" onClick={() => envoyer("api")} disabled={saving} className={`${PRIMARY} w-full`}>
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <MessageCircle className="w-4 h-4" />} Envoyer la relance
        </button>
      )}
      </div>
    </Fenetre>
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
    <Fenetre title="Historique" subtitle={`${creance.client_nom}, ${creance.reference}`} onClose={onClose}>
      <div className="space-y-4">
      {error && <Erreur message={error} />}
      {!items && !error && <Loader2 className="w-5 h-5 animate-spin text-slate-500 mx-auto" aria-label="Chargement" />}
      {items?.length === 0 && <p className="text-sm text-slate-600">Aucun paiement ni relance pour cette facture.</p>}
      {items && items.length > 0 && (
        <ol className="divide-y divide-slate-100">
          {items.map((h, i) => (
            <li key={i} className="py-3 first:pt-0 last:pb-0">
              <p className="font-semibold text-slate-900 text-sm">{titre(h)}</p>
              {detail(h) && <p className="text-sm text-slate-600 mt-0.5">{detail(h)}</p>}
              <p className="text-xs text-slate-600 mt-0.5">{fmtDateTime(h.date)}{h.auteur && `, ${h.auteur}`}</p>
            </li>
          ))}
        </ol>
      )}
      </div>
    </Fenetre>
  );
}
