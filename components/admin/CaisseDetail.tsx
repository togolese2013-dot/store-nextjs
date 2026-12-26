"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeftRight, ArrowUpRight, ChevronLeft, Loader2, Lock, ShoppingCart, Smartphone, Wallet } from "lucide-react";
import type { FinanceEntry } from "@/lib/admin-db";
import type { CaisseId, CaisseResume, CompteVendeur, Remise, VenteCaisse } from "@/lib/caisses";
import type { Cloture } from "@/lib/clotures";
import { nomSemaine, type Rappel } from "@/lib/semaine-caisse";
import { formatPrice } from "@/lib/utils";
import { ComptageModal, RemiseModal } from "@/components/admin/CaisseFenetres";
import { Chargement, Erreur, Flash } from "@/components/admin/Fenetre";
import { CONTROL } from "@/components/admin/FilterBar";
import { EcritureModal, TransfertModal } from "@/components/admin/FinanceModals";
import FinanceTable, { compteLabel, jourLabel } from "@/components/admin/FinanceTable";
import { MOBILE_CARDS } from "@/components/admin/mobileCards";
import PageHeader from "@/components/admin/PageHeader";
import { CARD, EMPTY, PRIMARY, ROW_CARDS, SECONDARY, TABLE_BOX, TD, TH, TH_END, THEAD } from "@/components/admin/ui";
import { useAdminSSE } from "@/components/admin/useAdminSSE";
import { Carte } from "@/components/admin/VentesStats";
import { AMBER, GREEN, RED, Tag } from "@/components/admin/VentesTable";

type Page =
  | { onglet: "ventes";   items: VenteCaisse[] }
  | { onglet: "rentrees"; items: FinanceEntry[] }
  | { onglet: "depenses"; items: FinanceEntry[] }
  | { onglet: "transferts"; items: FinanceEntry[] }
  | { onglet: "remises";  items: Remise[] }
  | { onglet: "clotures"; items: Cloture[] };
type Onglet = Page["onglet"];

const ONGLETS: { key: Onglet; label: string; vide: string }[] = [
  { key: "ventes",   label: "Ventes",   vide: "Aucune vente encaissée ici" },
  { key: "rentrees", label: "Rentrées", vide: "Aucune rentrée" },
  { key: "depenses", label: "Dépenses", vide: "Aucune dépense" },
  { key: "transferts", label: "Transferts", vide: "Aucun transfert" },
  { key: "remises",  label: "Remises",  vide: "Aucune remise d'argent" },
  { key: "clotures", label: "Clôtures", vide: "Aucune clôture" },
];

export const signed = (n: number) => `${n < 0 ? "−" : "+"} ${formatPrice(Math.abs(n))}`;
export const heure  = (value: string) =>
  new Date(value).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" });
export const quand  = (value: string) => `${jourLabel(value)}, ${heure(value)}`;
const plural = (n: number, word: string) => `${n} ${n > 1 ? word.split(" ").map(w => `${w}s`).join(" ") : word}`;

const REMISES = {
  attente: { label: "En attente", color: AMBER },
  recue:   { label: "Reçu",       color: GREEN },
  refusee: { label: "Pas reçu",   color: RED },
};

function Solde({ caisse, mienne, onRemettre }: { caisse: CaisseResume; mienne: boolean; onRemettre?: () => void }) {
  const { periode, semaine } = caisse;
  const lignes: [string, string][] = [
    [semaine ? "Au début de la semaine" : "Au début de la journée", formatPrice(periode.debut).replace("-", "− ")],
    ["Ventes en espèces", signed(periode.ventes)],
    ["Rentrées (anciennes ventes)", signed(periode.encaissements)],
    ["Dépenses en espèces", `− ${formatPrice(periode.depenses)}`],
    ...(Math.abs(periode.transferts) >= 0.01 ? [["Transferts", signed(periode.transferts)] as [string, string]] : []),
    ...(Math.abs(periode.autres) >= 0.01 ? [[caisse.id === null ? "Remises et autres" : "Remises", signed(periode.autres)] as [string, string]] : []),
  ];
  return (
    <div className="flex flex-col bg-emerald-800 text-white rounded-[12px] p-4 sm:p-5">
      <p className="text-sm text-emerald-100">{mienne ? "Dans ma caisse, en espèces" : "En espèces"}</p>
      <p className="mt-0.5 text-3xl font-bold tabular-nums whitespace-nowrap">{formatPrice(caisse.solde).replace("-", "− ")}</p>
      <p className="mt-1 text-xs text-emerald-100">{signed(periode.ventes + periode.encaissements - periode.depenses + periode.transferts)} {semaine ? "cette semaine" : "aujourd'hui"}</p>
      {semaine && <p className="mt-1 text-xs text-emerald-100">{nomSemaine(semaine)}</p>}
      <dl className="mt-auto pt-4 space-y-1 text-sm">
        {lignes.map(([label, value]) => (
          <div key={label} className="flex items-center justify-between gap-3">
            <dt className="text-emerald-100">{label}</dt><dd className="font-bold tabular-nums whitespace-nowrap">{value}</dd>
          </div>
        ))}
      </dl>
      {onRemettre && (
        <button type="button" onClick={onRemettre} disabled={caisse.solde - caisse.en_attente <= 0}
          className="mt-4 h-11 w-full rounded-[10px] bg-white text-emerald-900 text-sm font-bold hover:bg-emerald-50 disabled:opacity-60 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300">
          Remettre l&apos;argent
        </button>
      )}
    </div>
  );
}

/** The accounts shared by the shop: what they hold, and what this seller did on them. */
function Comptes({ comptes, mienne }: { comptes: CompteVendeur[]; mienne: boolean }) {
  return (
    <section aria-label="Mixx, Moov et virement" className="grid grid-cols-1 md:grid-cols-3 gap-2 sm:gap-3">
      {comptes.map(c => (
        <div key={c.mode} className={`${CARD} min-w-0 p-4`}>
          <div className="flex md:block items-baseline justify-between gap-3">
            <h2 className="font-bold text-slate-900">{compteLabel(c.mode)}</h2>
            <p className="text-lg font-bold text-slate-900 tabular-nums whitespace-nowrap">{formatPrice(c.disponible).replace("-", "− ")}</p>
          </div>
          <p className="text-xs text-slate-500 max-md:text-right">Disponible, toute la boutique</p>
          <dl className="mt-3 pt-3 border-t border-slate-100 space-y-1 text-sm text-slate-600">
            {([
              [mienne ? "J'ai encaissé" : "Encaissé", signed(c.encaisse)],
              [mienne ? "J'ai dépensé" : "Dépensé", `− ${formatPrice(c.depense)}`],
              ...(Math.abs(c.transfere) >= 0.01 ? [[mienne ? "J'ai transféré" : "Transféré", signed(c.transfere)]] : []),
            ]).map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3"><dt>{label}</dt><dd className="tabular-nums whitespace-nowrap">{value}</dd></div>
            ))}
            <div className="flex justify-between gap-3 font-bold text-slate-900">
              <dt>{mienne ? "Mon total de la semaine" : "Total de la semaine"}</dt><dd className="tabular-nums whitespace-nowrap">{signed(c.encaisse - c.depense + c.transfere)}</dd>
            </div>
          </dl>
        </div>
      ))}
    </section>
  );
}

/** What is left to do at the end of the week. Stays until it is done. */
function RappelSemaine({ rappel, mienne, onRemettre, onCompter }: { rappel: Rappel; mienne: boolean; onRemettre: () => void; onCompter: () => void }) {
  const { montant, cloture, retard, semaine } = rappel;
  return (
    <div className={`flex flex-wrap items-center gap-3 px-4 py-3 rounded-[12px] text-sm ${retard ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-900"}`}>
      <div className="flex-1 min-w-[200px]">
        <p className="font-bold">{montant > 0 ? `${formatPrice(montant)} à remettre` : "Caisse à clôturer"}</p>
        <p>{nomSemaine(semaine)}{retard ? ", terminée" : ""}{montant > 0 && cloture ? ". La caisse est aussi à clôturer" : ""}.</p>
      </div>
      {mienne && (
        <div className="flex flex-wrap gap-2">
          {montant > 0 && <button type="button" onClick={onRemettre} className={PRIMARY}>Remettre l&apos;argent</button>}
          {cloture && <button type="button" onClick={onCompter} className={montant > 0 ? `${SECONDARY} bg-white` : PRIMARY}>Clôturer ma caisse</button>}
        </div>
      )}
    </div>
  );
}

function Ventes({ items }: { items: VenteCaisse[] }) {
  const color = (n: number) => (n < 0 ? "text-red-700" : "text-emerald-700");
  return (
    <>
      <div className="lg:hidden space-y-2">
        {items.map(v => (
          <div key={v.id} className={`${CARD} p-3.5`}>
            <p className="flex items-center justify-between gap-2 text-xs text-slate-600">
              <span>{quand(v.created_at)}, {compteLabel(v.mode)}</span><span>{v.reference}</span>
            </p>
            <p className="mt-2 flex items-baseline justify-between gap-3">
              <span className="min-w-0 break-words font-semibold text-slate-900">{v.client}</span>
              <span className={`shrink-0 text-lg font-bold tabular-nums ${color(v.montant)}`}>{signed(v.montant)}</span>
            </p>
          </div>
        ))}
      </div>
      <div className={`${CARD} hidden lg:block overflow-x-auto`}>
        <table className="w-full text-sm">
          <thead className={THEAD}><tr><th className={TH}>Date</th><th className={TH}>Vente</th><th className={TH}>Payé en</th><th className={TH_END}>Montant</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {items.map(v => (
              <tr key={v.id}>
                <td className={`${TD} whitespace-nowrap`}><p className="font-medium text-slate-900">{jourLabel(v.created_at)}</p><p className="text-xs text-slate-600">{heure(v.created_at)}</p></td>
                <td className={TD}><p className="font-semibold text-slate-900 break-words">{v.client}</p><p className="text-xs text-slate-600">{v.reference}</p></td>
                <td className={`${TD} whitespace-nowrap`}>{compteLabel(v.mode)}</td>
                <td className={`${TD} text-right font-bold tabular-nums whitespace-nowrap ${color(v.montant)}`}>{signed(v.montant)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Remises({ items, avecNom }: { items: Remise[]; avecNom: boolean }) {
  return (
    <ul className={`${CARD} px-4 divide-y divide-slate-100`}>
      {items.map(r => (
        <li key={r.id} className="py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="font-bold text-slate-900 tabular-nums">{formatPrice(r.montant)}{avecNom && <span className="font-semibold"> · {r.staff_nom}</span>}</p>
            <p className="text-xs text-slate-600 break-words">
              {quand(r.created_at)}{r.statut === "recue" && r.traite_par && `, reçu par ${r.traite_par}`}{r.note && ` · ${r.note}`}
            </p>
          </div>
          <Tag {...REMISES[r.statut]} />
        </li>
      ))}
    </ul>
  );
}

function Clotures({ items }: { items: Cloture[] }) {
  return (
    <div className={TABLE_BOX}>
      <table className={`${MOBILE_CARDS} ${ROW_CARDS} w-full text-sm`}>
        <thead className={THEAD}><tr><th className={TH}>Date</th><th className={TH_END}>Attendu</th><th className={TH_END}>Compté</th><th className={TH_END}>Écart</th><th className={TH}>Motif</th></tr></thead>
        <tbody className="lg:divide-y lg:divide-slate-100">
          {items.map(c => {
            const ecart = c.compte.especes - c.attendu.especes;
            return (
              <tr key={c.id}>
                <td data-primary className={TD}>
                  <p className="font-semibold text-slate-900">{quand(c.created_at)}</p><p className="text-xs text-slate-600">{c.admin_nom}</p>
                  {c.modifiee && <Tag label="Caisse modifiée depuis" color={AMBER} />}
                </td>
                <td data-label="Attendu" className={`${TD} text-right tabular-nums`}><span>{formatPrice(c.attendu.especes)}</span></td>
                <td data-label="Compté" className={`${TD} text-right tabular-nums`}><span>{formatPrice(c.compte.especes)}</span></td>
                <td data-label="Écart" className={`${TD} text-right`}>
                  <span className={`font-semibold tabular-nums ${Math.abs(ecart) < 0.01 ? "text-emerald-700" : "text-red-700"}`}>{Math.abs(ecart) < 0.01 ? "Juste" : signed(ecart)}</span>
                </td>
                <td data-label="Motif" className={`${TD} text-slate-600 break-words`}><span>{c.motif ?? "—"}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Liste({ page, avecNom }: { page: Page; avecNom: boolean }) {
  switch (page.onglet) {
    case "ventes":   return <Ventes items={page.items} />;
    case "rentrees":
    case "transferts":
    case "depenses": return <FinanceTable items={page.items} canCorrect={false} onEdit={() => {}} onDelete={() => {}} />;
    case "remises":  return <Remises items={page.items} avecNom={avecNom} />;
    case "clotures": return <Clotures items={page.items} />;
  }
}

interface Props {
  /** Left out: the seller's own till, with its actions. Given: read by an administrator. */
  cible?:       CaisseId;
  canDepenser?: boolean;
  onBack?:      () => void;
}

/** One till: its cash, its day and its lists. */
export default function CaisseDetail({ cible, canDepenser = false, onBack }: Props) {
  const mienne = cible === undefined;
  const [caisse,  setCaisse]  = useState<CaisseResume | null>(null);
  const [comptes, setComptes] = useState<CompteVendeur[]>([]);
  const [page,    setPage]    = useState<Page | null>(null);
  const [total,   setTotal]   = useState(0);
  const [onglet,  setOnglet]  = useState<Onglet>("ventes");
  const [error,   setError]   = useState("");
  const [flash,   setFlash]   = useState("");
  const [more,    setMore]    = useState(false);
  const [fenetre, setFenetre] = useState<"depense" | "transfert" | "remise" | "comptage" | null>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  const load = useCallback(async (o: Onglet, previous?: Page) => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setError("");
    setMore(!!previous);
    const params = new URLSearchParams({ onglet: o, offset: String(previous?.items.length ?? 0) });
    if (cible !== undefined) params.set("id", cible === null ? "principale" : String(cible));
    try {
      const res  = await fetch(`/api/admin/finance/caisse?${params}`, { signal: controller.signal });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      setCaisse(body.caisse);
      setComptes(body.comptes ?? []);
      setTotal(body.total);
      setPage({ onglet: o, items: [...(previous?.items ?? []), ...body.items] } as Page);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error && !(err instanceof TypeError) && err.message ? err.message : "La caisse n'a pas pu être chargée. Vérifiez la connexion puis réessayez.");
    }
    setMore(false);
  }, [cible]);

  useEffect(() => { load(onglet); }, [load, onglet]);

  // A sale, or an answer to a handover, recorded on another device
  const { subscribe } = useAdminSSE();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = subscribe(e => {
      if (e.type !== "finance" && e.type !== "vente") return;
      clearTimeout(timer);
      timer = setTimeout(() => load(onglet), 400);
    });
    return () => { off(); clearTimeout(timer); };
  }, [subscribe, load, onglet]);

  const close = useCallback(() => setFenetre(null), []);
  function saved(message: string) {
    const next: Onglet = fenetre === "depense" ? "depenses" : fenetre === "transfert" ? "transferts" : fenetre === "remise" ? "remises" : "clotures";
    setFenetre(null);
    setFlash(message);
    setTimeout(() => setFlash(""), 3500);
    if (next === onglet) load(next); else setOnglet(next);
  }

  const header = mienne
    ? <PageHeader title="Ma caisse" {...(canDepenser && {
        ctaLabel: "Nouvelle dépense", ctaShortLabel: "Dépense", onCtaClick: () => setFenetre("depense"),
        extra: <button type="button" onClick={() => setFenetre("transfert")} className={SECONDARY}><ArrowLeftRight className="w-4 h-4" /> Transfert</button>,
      })} />
    : <PageHeader title={caisse ? (caisse.id === null ? caisse.nom : `Caisse de ${caisse.nom}`) : "Caisse"}
        extra={<button type="button" onClick={onBack} className={SECONDARY}><ChevronLeft className="w-4 h-4" /> Toutes les caisses</button>} />;

  if (!caisse) return <div className="space-y-5">{header}{error ? <Erreur message={error} onRetry={() => load(onglet)} /> : <Chargement />}</div>;

  const { periode, semaine, rappel, derniere_cloture: cloture } = caisse;
  const duree = semaine ? "de la semaine" : "du jour";
  const de = mienne ? "Mes " : "", current = ONGLETS.find(o => o.key === onglet)!;
  const titre = (text: string) => (mienne ? `${de}${text}` : text[0].toUpperCase() + text.slice(1));
  const disponibles = Object.fromEntries([["especes", caisse.solde - caisse.en_attente], ...comptes.map(c => [c.mode, c.disponible])]);
  const ready = page?.onglet === onglet;
  const anciennes = periode.encaissements + periode.encaissements_autres;

  return (
    <div className="space-y-5">
      <Flash message={flash} />
      {header}

      {rappel && <RappelSemaine rappel={rappel} mienne={mienne} onRemettre={() => setFenetre("remise")} onCompter={() => setFenetre("comptage")} />}

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2 sm:gap-3">
        <Solde caisse={caisse} mienne={mienne} onRemettre={mienne ? () => setFenetre("remise") : undefined} />
        <div className="grid grid-cols-2 gap-2 sm:gap-3">
          <Carte title={titre(`ventes ${duree}`)} icon={ShoppingCart} value={formatPrice(periode.ventes + periode.autres_modes - periode.encaissements_autres)}>
            <p className="mt-1 text-xs text-slate-500">{periode.paiements ? plural(periode.paiements, "paiement reçu") : "Aucun paiement reçu"}</p>
            {anciennes > 0 && <p className="text-xs text-slate-500">Rentrées : {formatPrice(anciennes)} d&apos;anciennes ventes</p>}
          </Carte>
          <Carte title={titre(`dépenses ${duree}`)} icon={ArrowUpRight} value={formatPrice(periode.depenses + periode.depenses_autres)}>
            <p className="mt-1 text-xs text-slate-500">{periode.nb_depenses ? plural(periode.nb_depenses, "dépense") : "Aucune dépense"}</p>
            {periode.depenses_autres > 0 && <p className="text-xs text-slate-500">Dont {formatPrice(periode.depenses_autres)} hors espèces</p>}
          </Carte>
          {caisse.id === null && <Carte title={periode.virement ? "Mixx, Moov et virement" : `Mixx et Moov ${duree}`} icon={Smartphone} value={formatPrice(periode.autres_modes)}>
            <p className="mt-1 text-xs text-slate-500">Déjà sur les comptes de la boutique</p>
          </Carte>}
          <div className={caisse.id === null ? "contents" : "col-span-2 grid"}><Carte title={mienne ? "Ma dernière clôture" : "Dernière clôture"} icon={Lock} value={cloture ? quand(cloture.created_at) : "Jamais faite"}>
            {mienne
              ? <button type="button" onClick={() => setFenetre("comptage")} className="mt-1 text-left text-xs text-slate-500 underline underline-offset-2 hover:text-slate-800">Compter ma caisse</button>
              : cloture && <p className={`mt-1 text-xs ${Math.abs(cloture.ecart) < 0.01 ? "text-slate-500" : "font-semibold text-red-700"}`}>{Math.abs(cloture.ecart) < 0.01 ? "Compte juste" : `Écart ${signed(cloture.ecart)}`}</p>}
          </Carte></div>
        </div>
      </div>

      {comptes.length > 0 && <Comptes comptes={comptes} mienne={mienne} />}

      <div role="group" aria-label="Affichage" className="grid grid-cols-3 gap-1.5 sm:flex sm:gap-2">
        {ONGLETS.map(o => (
          <button key={o.key} type="button" aria-pressed={onglet === o.key} onClick={() => setOnglet(o.key)}
            className={`${CONTROL} max-sm:px-0 max-sm:text-xs font-semibold whitespace-nowrap ${onglet === o.key ? "bg-emerald-800 text-white" : "bg-slate-200/70 text-slate-700 hover:bg-slate-200"}`}>
            {o.label}
          </button>
        ))}
      </div>

      {mienne && onglet === "remises" && caisse.en_attente > 0 && (
        <div className="px-4 py-3 rounded-[12px] bg-amber-100 text-amber-900 text-sm">
          <p className="font-bold">{formatPrice(caisse.en_attente)} en attente</p>
          <p>Votre caisse baissera quand un responsable confirmera.</p>
        </div>
      )}

      {error && <Erreur message={error} onRetry={() => load(onglet)} />}
      {!ready ? !error && <Chargement /> : page.items.length === 0 ? (
        <div className={EMPTY}><Wallet className="w-10 h-10 opacity-30" /><p className="font-semibold">{current.vide}</p></div>
      ) : (
        <>
          <Liste page={page} avecNom={caisse.id === null} />
          {page.items.length < total && (
            <button type="button" disabled={more} onClick={() => load(onglet, page)} className={`${SECONDARY} w-full sm:w-auto`}>
              {more && <Loader2 className="w-4 h-4 animate-spin" />} Voir plus
            </button>
          )}
        </>
      )}

      {fenetre === "depense"  && <EcritureModal initialType="depense" caisseSeule disponibles={disponibles} onClose={close} onSaved={saved} />}
      {fenetre === "transfert" && <TransfertModal disponibles={disponibles} onClose={close} onSaved={saved} />}
      {fenetre === "remise"   && <RemiseModal   caisse={caisse} onClose={close} onSaved={saved} onStale={() => load(onglet)} />}
      {fenetre === "comptage" && <ComptageModal caisse={caisse} onClose={close} onSaved={saved} onStale={() => load(onglet)} />}
    </div>
  );
}
