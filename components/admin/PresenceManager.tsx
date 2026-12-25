"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarClock, Clock, Loader2, LogIn, LogOut, Pencil, Plus } from "lucide-react";
import type { PresencePersonne } from "@/lib/presence";
import { bilanMois, duree, JOURS, prevuLe, TOLERANCE, type BilanJour, type BilanMois, type Presence, type Semaine } from "@/lib/presence-regles";
import { sendJson } from "@/lib/send-json";
import { Champ, Interrupteur } from "@/components/admin/Champ";
import Fenetre, { Boutons, Chargement, Confirmation, Erreur, Flash } from "@/components/admin/Fenetre";
import MoisNav, { moisEnLettres } from "@/components/admin/MoisNav";
import PageHeader from "@/components/admin/PageHeader";
import { CARD, EMPTY, INPUT, PRIMARY, SECONDARY } from "@/components/admin/ui";
import { AMBER, GREEN, GREY, RED, Tag } from "@/components/admin/VentesTable";

interface Data { personnes: PresencePersonne[]; aujourdhui: string }
interface Moi { id: number; compte: "admin" | "staff" }

const jourEnLettres = (jour: string) => new Date(`${jour}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? "s" : ""}`;

function etiquette(j: BilanJour): { label: string; color: string } | null {
  if (j.etat === "conge") return { label: "Congé", color: GREY };
  if (j.etat === "absent") return { label: "Absent", color: RED };
  if (j.etat !== "present") return null;
  if (j.depart_oublie) return { label: "Départ non noté", color: AMBER };
  return j.retard > 0 ? { label: `Retard ${duree(j.retard)}` , color: AMBER } : { label: "Présent", color: GREEN };
}

/** Arrivals and departures. A team member only receives their own days. */
export default function PresenceManager({ moi, admin }: { moi: Moi; admin: boolean }) {
  const [mois,     setMois]     = useState(() => new Date().toISOString().slice(0, 7)); // Togo is on UTC
  const [data,     setData]     = useState<Data | null>(null);
  const [error,    setError]    = useState("");
  const [flash,    setFlash]    = useState({ message: "", error: false });
  const [saving,   setSaving]   = useState(false);
  const [leaving,  setLeaving]  = useState(false);
  const [opened,   setOpened]   = useState<string | null>(null);
  const [today,    setToday]    = useState<{ presence: Presence | null; prevu: [string, string] | null } | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const res  = await fetch(`/api/admin/presence?mois=${mois}`, { signal, cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      const { personnes, aujourdhui } = body as Data;
      setData({ personnes, aujourdhui }); setError("");
      const mine = personnes.find(p => p.id === moi.id && p.compte === moi.compte);
      // Kept while another month is shown
      if (mine && aujourdhui.startsWith(mois)) setToday({ presence: mine.presences.find(p => p.jour === aujourdhui) ?? null, prevu: prevuLe(mine.horaires, aujourdhui) });
    } catch (err) {
      if (!signal?.aborted) setError((err as Error).message || "Les présences n'ont pas pu être chargées.");
    }
  }, [mois, moi.id, moi.compte]);
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  function done(message: string, failed = false) {
    setFlash({ message, error: failed }); setTimeout(() => setFlash({ message: "", error: false }), 3500);
    load();
  }

  async function pointer(quoi: "arrivee" | "depart"): Promise<string | null> {
    if (saving) return null;
    setSaving(true);
    const { error: refus, data: saved } = await sendJson(`/api/admin/presence/${quoi}`, "POST");
    setSaving(false);
    if (!refus) done(`${quoi === "arrivee" ? "Arrivée notée" : "Départ noté"} à ${saved.heure} ✓`);
    return refus;
  }

  const bilans  = useMemo(() => (data?.personnes ?? []).map(p => ({ personne: p, bilan: bilanMois(mois, p.horaires, p.presences, data!.aujourdhui) })), [data, mois]);
  const ouverte = bilans.find(b => `${b.personne.compte}_${b.personne.id}` === opened);
  const max     = new Date().toISOString().slice(0, 7);

  return (
    <div className="space-y-5">
      <Flash message={flash.message} error={flash.error} />
      <PageHeader title="Présence" />

      {today && (
        <section aria-label="Ma journée" className={`${CARD} p-5 flex flex-wrap items-center gap-4`}>
          <div className="flex-1 min-w-52">
            <p className="font-bold text-slate-900">Ma journée</p>
            <p className="text-sm text-slate-600">
              {today.presence?.arrivee ? `Arrivée à ${today.presence.arrivee}${today.presence.depart ? `, départ à ${today.presence.depart}` : ""}` : today.presence?.conge ? "En congé" : "Arrivée pas encore notée"}
              {today.prevu && `. Prévu : ${today.prevu[0]} à ${today.prevu[1]}`}
            </p>
          </div>
          {!today.presence?.arrivee
            ? <button type="button" disabled={saving} onClick={async () => { const refus = await pointer("arrivee"); if (refus) done(refus, true); }} className={`${PRIMARY} max-sm:w-full`}>{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogIn className="w-4 h-4" />} Noter mon arrivée</button>
            : <button type="button" disabled={saving} onClick={() => setLeaving(true)} className={`${today.presence.depart ? SECONDARY : PRIMARY} max-sm:w-full`}><LogOut className="w-4 h-4" /> {today.presence.depart ? "Changer mon départ" : "Noter mon départ"}</button>}
        </section>
      )}

      <MoisNav mois={mois} max={max} onChange={setMois} />
      {error && <Erreur message={error} onRetry={() => load()} />}
      {!data ? !error && <Chargement /> : bilans.length === 0 ? (
        <div className={EMPTY}><Clock className="w-10 h-10 opacity-30" /><p className="font-semibold">Personne à suivre</p></div>
      ) : admin ? (
        <ul className="grid md:grid-cols-2 xl:grid-cols-3 gap-2.5">
          {bilans.map(({ personne: p, bilan }) => {
            const jour = mois === data.aujourdhui.slice(0, 7) ? bilan.jours.find(j => j.jour === data.aujourdhui) : undefined;
            const tag  = jour && etiquette(jour);
            return (
              <li key={`${p.compte}_${p.id}`} className={`${CARD} min-w-0 p-5 text-sm`}>
                <div className="flex items-baseline justify-between gap-3">
                  <p className="min-w-0 font-bold text-slate-900 text-base break-words">{p.nom}</p>
                  {tag && <Tag {...tag} />}
                </div>
                <Totaux bilan={bilan} />
                {p.horaires.length === 0 && <p className="mt-1 text-[13px] text-slate-600">Pas d&apos;horaires : retards et absences ne sont pas calculés.</p>}
                <button type="button" onClick={() => setOpened(`${p.compte}_${p.id}`)} className={`${SECONDARY} mt-4 w-full`}><CalendarClock className="w-4 h-4" /> Jours et horaires</button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className={`${CARD} p-5 text-sm`}>
          <Totaux bilan={bilans[0].bilan} />
          <Jours bilan={bilans[0].bilan} />
        </div>
      )}
      <p className="text-[13px] text-slate-600">Retard compté à partir de {TOLERANCE + 1} minutes. Les pauses ne sont pas retirées des heures.</p>

      {ouverte && data && <Detail key={opened} personne={ouverte.personne} bilan={ouverte.bilan} mois={mois} aujourdhui={data.aujourdhui} onClose={() => setOpened(null)} onDone={done} />}
      {leaving && (
        <Confirmation title="Noter mon départ" message="L'heure enregistrée est celle de maintenant." actionLabel="Noter mon départ" onClose={() => setLeaving(false)}
          onConfirm={async () => { const refus = await pointer("depart"); if (!refus) setLeaving(false); return refus; }} />
      )}
    </div>
  );
}

function Totaux({ bilan: b }: { bilan: BilanMois }) {
  return (
    <>
      <p className="mt-1 text-slate-900 tabular-nums"><b className="font-semibold">{pluriel(b.presents, "jour")}</b>, {duree(b.minutes)}</p>
      <p className="mt-0.5 text-slate-600 tabular-nums">
        {[
          b.retards > 0 ? `${pluriel(b.retards, "retard")} (${duree(b.minutes_retard)})` : "Aucun retard", b.absences > 0 ? pluriel(b.absences, "absence") : "aucune absence",
          ...(b.conges > 0 ? [`${pluriel(b.conges, "jour")} de congé`] : []), ...(b.oublis > 0 ? [`${pluriel(b.oublis, "départ")} non noté${b.oublis > 1 ? "s" : ""}`] : []),
        ].join(", ")}
      </p>
    </>
  );
}

function Jours({ bilan, onEdit }: { bilan: BilanMois; onEdit?: (jour: BilanJour) => void }) {
  const jours = bilan.jours.filter(j => ["present", "conge", "absent"].includes(j.etat)).reverse();
  if (jours.length === 0) return <p className="py-8 text-center text-sm text-slate-600">Rien ce mois-ci</p>;
  return (
    <ul className="mt-3 divide-y divide-slate-100">
      {jours.map(j => {
        const tag = etiquette(j);
        return (
          <li key={j.jour} className="py-2.5 flex items-center gap-3 text-sm">
            <div className="flex-1 min-w-0">
              <p className="text-slate-900 first-letter:uppercase">{jourEnLettres(j.jour)}</p>
              <p className="text-[13px] text-slate-600 tabular-nums break-words">
                {j.presence?.arrivee ? `${j.presence.arrivee} à ${j.presence.depart ?? "…"}${j.minutes ? `, ${duree(j.minutes)}` : ""}` : j.prevu ? `Prévu ${j.prevu[0]} à ${j.prevu[1]}` : ""}
                {j.presence?.corrige_par && ` (corrigé par ${j.presence.corrige_par}${j.presence.motif ? ` : ${j.presence.motif}` : ""})`}
              </p>
            </div>
            {tag && <Tag {...tag} />}
            {onEdit && <button type="button" aria-label={`Corriger ${jourEnLettres(j.jour)}`} title="Corriger" onClick={() => onEdit(j)} className="w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-[10px] text-slate-600 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"><Pencil className="w-4 h-4" /></button>}
          </li>
        );
      })}
    </ul>
  );
}

type Vue = { nom: "jours" } | { nom: "horaires" } | { nom: "jour"; jour: string };

/** Days and hours of one person, for administrators. */
function Detail({ personne, bilan, mois, aujourdhui, onClose, onDone }: {
  personne: PresencePersonne; bilan: BilanMois; mois: string; aujourdhui: string; onClose: () => void; onDone: (message: string) => void;
}) {
  const [vue,  setVue]  = useState<Vue>({ nom: "jours" });
  const [busy, setBusy] = useState(false);
  const back  = () => setVue({ nom: "jours" });
  const saved = (message: string) => { back(); onDone(message); };
  const qui   = { id: personne.id, compte: personne.compte };

  return (
    <Fenetre title={vue.nom === "horaires" ? "Horaires" : vue.nom === "jour" ? "Corriger un jour" : "Présence"} subtitle={vue.nom === "jours" ? `${personne.nom}, ${moisEnLettres(mois)}` : personne.nom}
      busy={busy} stay={vue.nom !== "jours"} onClose={onClose}>
      {vue.nom === "jours" ? (
        <>
          <div className="flex gap-2">
            <button type="button" onClick={() => setVue({ nom: "horaires" })} className={`${SECONDARY} flex-1`}><Clock className="w-4 h-4" /> Horaires</button>
            <button type="button" onClick={() => setVue({ nom: "jour", jour: mois === aujourdhui.slice(0, 7) ? aujourdhui : `${mois}-01` })} className={`${SECONDARY} flex-1`}><Plus className="w-4 h-4" /> Un jour</button>
          </div>
          <Jours bilan={bilan} onEdit={j => setVue({ nom: "jour", jour: j.jour })} />
        </>
      ) : vue.nom === "horaires"
        ? <Horaires personne={personne} aujourdhui={aujourdhui} send={body => sendJson("/api/admin/presence/horaires", "PUT", { ...qui, ...body })} onBusy={setBusy} onSaved={saved} onBack={back} />
        : <Jour personne={personne} mois={mois} initial={vue.jour} send={body => sendJson("/api/admin/presence/jour", "PUT", { ...qui, ...body })} onBusy={setBusy} onSaved={saved} onBack={back} />}
    </Fenetre>
  );
}

interface FormProps {
  personne: PresencePersonne;
  send:     (body: Record<string, unknown>) => ReturnType<typeof sendJson>;
  onBusy:   (busy: boolean) => void;
  onSaved:  (message: string) => void;
  onBack:   () => void;
}

function useSave({ send, onBusy, onSaved }: Pick<FormProps, "send" | "onBusy" | "onSaved">, message: string) {
  const [saving, setSaving] = useState(false);
  const [error,  setError]  = useState("");
  async function save(body: Record<string, unknown>) {
    if (saving) return;
    setSaving(true); onBusy(true); setError("");
    const { error: refus } = await send(body);
    onBusy(false); setSaving(false);
    if (refus) setError(refus); else onSaved(message);
  }
  return { saving, error, save };
}

function Horaires({ personne, aujourdhui, onBack, ...actions }: FormProps & { aujourdhui: string }) {
  const actuel = personne.horaires.at(-1);
  const [semaine, setSemaine] = useState<Semaine>(actuel?.semaine ?? JOURS.map((_, i) => (i < 6 ? ["08:00", "18:00"] : null)));
  const [depuis,  setDepuis]  = useState(aujourdhui);
  const { saving, error, save } = useSave(actions, "Horaires enregistrés ✓");
  const change = (i: number, value: Semaine[number]) => setSemaine(s => s.map((j, n) => (n === i ? value : j)));

  return (
    <form onSubmit={e => { e.preventDefault(); save({ depuis, semaine }); }} className="space-y-4">
      <ul className="space-y-1.5">
        {JOURS.map((nom, i) => {
          const jour = semaine[i];
          return (
            <li key={nom} className="flex flex-wrap items-center gap-x-3 gap-y-1 min-h-11">
              <div className="w-36"><Interrupteur label={nom} checked={jour !== null} onChange={on => change(i, on ? semaine.find(Boolean) ?? ["08:00", "18:00"] : null)} /></div>
              {jour ? (
                <div className="flex-1 min-w-48 flex items-center gap-2">
                  <input type="time" required aria-label={`${nom}, début`} value={jour[0]} onChange={e => change(i, [e.target.value, jour[1]])} className={INPUT} />
                  <input type="time" required aria-label={`${nom}, fin`} value={jour[1]} onChange={e => change(i, [jour[0], e.target.value])} className={INPUT} />
                </div>
              ) : <span className="text-sm text-slate-500">Repos</span>}
            </li>
          );
        })}
      </ul>
      <Champ label="À partir du" help="Les jours d'avant gardent leurs anciens horaires.">
        <input type="date" required value={depuis} onChange={e => setDepuis(e.target.value)} className={INPUT} />
      </Champ>
      {error && <Erreur message={error} />}
      <Boutons label="Enregistrer" saving={saving} closeLabel="Retour" onClose={onBack} />
    </form>
  );
}

function Jour({ personne, mois, initial, onBack, ...actions }: FormProps & { mois: string; initial: string }) {
  const lire = (jour: string) => {
    const p = personne.presences.find(x => x.jour === jour);
    return { jour, arrivee: p?.arrivee ?? "", depart: p?.depart ?? "", conge: p?.conge ?? false, motif: p?.motif ?? "" };
  };
  const [form, setForm] = useState(() => lire(initial));
  const { saving, error, save } = useSave(actions, "Jour corrigé ✓");
  const fin = new Date(Date.UTC(Number(mois.slice(0, 4)), Number(mois.slice(5)), 0)).toISOString().slice(0, 10);

  return (
    <form onSubmit={e => { e.preventDefault(); save(form.conge ? { ...form, arrivee: "", depart: "" } : form); }} className="space-y-4">
      <Champ label="Jour"><input type="date" required min={`${mois}-01`} max={fin} value={form.jour} onChange={e => setForm(lire(e.target.value))} className={INPUT} /></Champ>
      <Interrupteur label="Congé" checked={form.conge} onChange={conge => setForm(f => ({ ...f, conge }))} />
      {!form.conge && (
        <div className="grid grid-cols-2 gap-3">
          <Champ label="Arrivée"><input type="time" value={form.arrivee} onChange={e => setForm(f => ({ ...f, arrivee: e.target.value }))} className={INPUT} /></Champ>
          <Champ label="Départ"><input type="time" value={form.depart} onChange={e => setForm(f => ({ ...f, depart: e.target.value }))} className={INPUT} /></Champ>
        </div>
      )}
      <Champ label="Motif" detail="Facultatif"><input type="text" maxLength={255} value={form.motif} onChange={e => setForm(f => ({ ...f, motif: e.target.value }))} className={INPUT} /></Champ>
      {!form.conge && !form.arrivee && <p className="text-[13px] text-slate-600">Sans heure d&apos;arrivée, ce qui était noté ce jour-là est effacé.</p>}
      {error && <Erreur message={error} />}
      <Boutons label="Enregistrer" saving={saving} closeLabel="Retour" onClose={onBack} />
    </form>
  );
}
