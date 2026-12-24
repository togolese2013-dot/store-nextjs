"use client";

import { useState, useEffect, useCallback } from "react";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  BarChart, Bar, PieChart, Pie, Cell, ResponsiveContainer,
  ComposedChart, Area,
} from "recharts";
import { BarChart2, FileSpreadsheet, FileText, Filter, Package, Printer, RotateCcw } from "lucide-react";
import PageHeader from "./PageHeader";
import TabBar from "./TabBar";
import { Chargement, Erreur } from "./Fenetre";
import { Select } from "./FilterBar";
import { AMBER, GREEN, GREY, RED, Tag } from "./VentesTable";
import { CARD, EMPTY, INPUT, LABEL, PRIMARY, ROW_CARDS, SECONDARY, TABLE_BOX, TD, TH, TH_END, THEAD } from "./ui";
import { MOBILE_CARDS } from "./mobileCards";

// ─── Types ────────────────────────────────────────────────────────────────────

type Tab = "rapports" | "tendances" | "performance";

type RapportRow = {
  id:              number;
  reference:       string;
  created_at:      string;
  client_nom:      string;
  vendeur:         string | null;
  total:           number;
  montant_paye:    number;
  reste:           number;
  statut_paiement: string | null;
  statut:          string;
};

type User = { id: number; nom: string };

type PerfProduit = {
  nom: string; reference: string; prix: number; prix_achat: number | null;
  quantite: number; ca: number; marge_brute: number; taux_marge: number; nb_ventes: number;
};
type PerfData = {
  stats:    { nb_produits: number; ca: number; marge_brute: number; quantite_vendue: number };
  produits: PerfProduit[];
  evolution: { date: string; quantite: number; ca: number }[];
};

type TendancesData = {
  stats:              { nb_ventes: number; ca: number; panier_moyen: number; annee: number };
  evolution:          { label: string; mois: number; nb_ventes: number; ca: number; panier_moyen: number; montant_paye: number }[];
  details:            { periode: string; nb_ventes: number; ca: number; panier_moyen: number; montant_paye: number }[];
  top_produits:       { nom: string; quantite: number; ca: number; pourcentage: number }[];
  methodes_paiement:  { methode: string; nb_ventes: number; montant: number; pourcentage: number }[];
  comparaison:        { labels: string[]; annee_courante: number[]; annee_precedente: number[] };
};

// ─── Constants ────────────────────────────────────────────────────────────────

const TYPES_RAPPORT = [
  { value: "ventes",       label: "Rapport des Ventes" },
  { value: "achats",       label: "Rapport des Achats" },
  { value: "depenses",     label: "Rapport des Dépenses" },
  { value: "rentrees",     label: "Rapport des Rentrées" },
  { value: "combine",      label: "Dépenses et Rentrées (Combiné)" },
  { value: "financier",    label: "Rapport Financier" },
  { value: "mobile_money", label: "Transactions Mobile Money" },
  { value: "clients",      label: "Rapport Clients" },
  { value: "produits",     label: "Rapport Produits" },
  { value: "stock",        label: "Rapport de Stock" },
  { value: "activites",    label: "Rapport des Activités" },
];

const PERIODES_RAPPORT = [
  { value: "aujourd_hui",   label: "Aujourd'hui" },
  { value: "cette_semaine", label: "Cette semaine" },
  { value: "ce_mois",       label: "Ce Mois" },
  { value: "ce_trimestre",  label: "Ce trimestre" },
  { value: "cette_annee",   label: "Cette année" },
  { value: "tout",          label: "Tout" },
];

const STATUTS_VENTES = [
  { value: "all",       label: "Tous les statuts" },
  { value: "paye",      label: "Payé" },
  { value: "valide",    label: "Validé" },
  { value: "brouillon", label: "Brouillon" },
  { value: "annule",    label: "Annulé" },
];

const COLUMN_LABELS: Record<string, { col3: string; col4: string; col5: string }> = {
  ventes:       { col3: "Client",       col4: "Vendeur",      col5: "Montant Total" },
  achats:       { col3: "Fournisseur",  col4: "Type",         col5: "Montant Total" },
  depenses:     { col3: "Description",  col4: "Opérateur",    col5: "Montant" },
  rentrees:     { col3: "Description",  col4: "Opérateur",    col5: "Montant" },
  combine:      { col3: "Description",  col4: "Opérateur",    col5: "Montant" },
  financier:    { col3: "Description",  col4: "Opérateur",    col5: "Montant" },
  mobile_money: { col3: "Client",       col4: "Vendeur",      col5: "Montant Total" },
  clients:      { col3: "Nom client",   col4: "Téléphone",    col5: "Solde" },
  produits:     { col3: "Produit",      col4: "Catégorie",    col5: "Prix unitaire" },
  stock:        { col3: "Produit",      col4: "Mouvement",    col5: "Quantité" },
  activites:    { col3: "Description",  col4: "Acteur",       col5: "Montant" },
};

const NO_RESTE_TYPES = new Set(["depenses", "rentrees", "combine", "financier", "clients", "produits", "stock", "activites", "achats"]);

const CHART_COLORS = ["#065f46", "#34d399", "#f59e0b", "#64748b", "#a7f3d0"];
const CURRENT_YEAR = new Date().getFullYear();
const YEARS = [CURRENT_YEAR - 2, CURRENT_YEAR - 1, CURRENT_YEAR];

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fmtPrice(n: number) {
  return new Intl.NumberFormat("fr-FR").format(n) + " FCFA";
}

function fmtAxis(n: number) {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 1_000)     return (n / 1_000).toFixed(0) + "k";
  return String(n);
}

function formatPrice(n: number, type: string) {
  if (type === "stock") return String(n);
  return new Intl.NumberFormat("fr-FR").format(n) + " FCFA";
}

function formatDate(s: string) {
  const d = new Date(s);
  return (
    d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" }) +
    " " +
    d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
  );
}

function StatutBadge({ statut, statut_paiement }: { statut: string; statut_paiement: string | null }) {
  const key = statut_paiement === "paye_total" || statut === "paye_total" ? "paye"
    : statut_paiement === "acompte" ? "acompte"
    : statut;

  const map: Record<string, string> = {
    paye: GREEN, paye_total: GREEN, valide: GREEN, acompte: AMBER, annule: RED, brouillon: GREY,
    recu: GREEN, en_attente: AMBER, en_stock: GREEN, rupture: RED, depense: RED, rentree: GREEN,
    vente: GREEN, caisse: GREY, transfert: GREY, entree: GREEN, sortie: AMBER,
  };
  const labels: Record<string, string> = {
    paye: "Payé", paye_total: "Payé", valide: "Validé", acompte: "Acompte",
    annule: "Annulé", brouillon: "Brouillon", recu: "Reçu", en_attente: "En attente",
    en_stock: "En stock", rupture: "Rupture", depense: "Dépense", rentree: "Rentrée",
    vente: "Vente", caisse: "Caisse", transfert: "Transfert",
    entree: "Entrée", sortie: "Sortie",
  };

  return <Tag label={labels[key] ?? key} color={map[key] ?? GREY} />;
}

/** Figures at the top of a tab: the first one stands out */
function Chiffres({ items }: { items: { label: string; value: string }[] }) {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
      {items.map((item, i) => (
        <div key={item.label} className={`min-w-0 p-3 sm:p-4 rounded-[12px] shadow-sm ${i === 0 ? "bg-emerald-800 text-white" : "bg-white"}`}>
          <p className={`text-xs font-medium ${i === 0 ? "text-emerald-100" : "text-slate-600"}`}>{item.label}</p>
          <p className="mt-1 text-base sm:text-xl font-bold tabular-nums whitespace-nowrap">{item.value}</p>
        </div>
      ))}
    </div>
  );
}

// ─── Onglet Rapports ──────────────────────────────────────────────────────────

function RapportsTab() {
  const [type,         setType]         = useState("ventes");
  const [periode,      setPeriode]      = useState("ce_mois");
  const [utilisateur,  setUtilisateur]  = useState("all");
  const [statut,       setStatut]       = useState("all");
  const [rows,         setRows]         = useState<RapportRow[]>([]);
  const [users,        setUsers]        = useState<User[]>([]);
  const [loading,      setLoading]      = useState(false);
  const [generated,    setGenerated]    = useState(false);

  const cols = COLUMN_LABELS[type] ?? COLUMN_LABELS["ventes"];
  const hideReste = NO_RESTE_TYPES.has(type);

  async function generate() {
    setLoading(true);
    const params = new URLSearchParams({ type, periode, utilisateur, statut });
    const res  = await fetch(`/api/admin/rapports?${params}`);
    const data = await res.json();
    setRows(data.rows ?? []);
    setUsers(data.utilisateurs ?? []);
    setGenerated(true);
    setLoading(false);
  }

  function exportCSV() {
    const header = ["Référence", "Date", cols.col3, cols.col4, cols.col5, "Statut"];
    const csvRows = rows.map(r =>
      [r.reference, formatDate(r.created_at), r.client_nom, r.vendeur ?? "", r.total, r.statut].join(";")
    );
    const csv  = "﻿" + [header.join(";"), ...csvRows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href = url; a.download = `rapport-${type}-${periode}.csv`; a.click();
    URL.revokeObjectURL(url);
  }

  const totalMontant = rows.reduce((s, r) => s + Number(r.total), 0);
  const totalPaye    = rows.reduce((s, r) => s + Number(r.montant_paye), 0);
  const totalReste   = rows.reduce((s, r) => s + Number(r.reste), 0);


  return (
    <div className="space-y-5">
      <div className={`${CARD} p-4 sm:p-5 space-y-4`}>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className={LABEL}>Type de Rapport</label>
            <Select aria-label="Type de Rapport" value={type} onChange={e => { setType(e.target.value); setGenerated(false); }} className="w-full align-top [&>select]:h-11">
              {TYPES_RAPPORT.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
            </Select>
          </div>
          <div>
            <label className={LABEL}>Période</label>
            <Select aria-label="Période" value={periode} onChange={e => setPeriode(e.target.value)} className="w-full align-top [&>select]:h-11">
              {PERIODES_RAPPORT.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
            </Select>
          </div>
          <div>
            <label className={LABEL}>Utilisateur</label>
            <Select aria-label="Utilisateur" value={utilisateur} onChange={e => setUtilisateur(e.target.value)} className="w-full align-top [&>select]:h-11">
              <option value="all">Tous les utilisateurs</option>
              {users.map(u => <option key={u.id} value={String(u.id)}>{u.nom}</option>)}
            </Select>
          </div>
          <div>
            <label className={LABEL}>Statut</label>
            <Select aria-label="Statut" value={statut} onChange={e => setStatut(e.target.value)} className="w-full align-top [&>select]:h-11">
              {STATUTS_VENTES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
            </Select>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={generate} disabled={loading}
            className={PRIMARY}>
            <FileText className="w-4 h-4" />
            {loading ? "Génération…" : "Générer le rapport"}
          </button>
          {generated && rows.length > 0 && (
            <>
              <button onClick={exportCSV}
                className={SECONDARY}>
                <FileSpreadsheet className="w-4 h-4" />
                Exporter en Excel
              </button>
              <button onClick={() => window.print()}
                className={SECONDARY}>
                <Printer className="w-4 h-4" />
                Imprimer
              </button>
            </>
          )}
        </div>
      </div>

      {generated && (
        <div className="space-y-3">
          <div className="flex items-end justify-between flex-wrap gap-3">
            <div>
              <h2 className="font-bold text-slate-900">{TYPES_RAPPORT.find(t => t.value === type)?.label}</h2>
              <p className="text-sm text-slate-600">{rows.length} résultat(s)</p>
            </div>
            {rows.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm tabular-nums">
                <div className="sm:text-right">
                  <p className="text-xs text-slate-600">Total</p>
                  <p className="font-bold text-slate-900">{formatPrice(totalMontant, type)}</p>
                </div>
                {!hideReste && (
                  <>
                    <div className="sm:text-right">
                      <p className="text-xs text-slate-600">Payé</p>
                      <p className="font-bold text-emerald-700">{formatPrice(totalPaye, type)}</p>
                    </div>
                    <div className="sm:text-right">
                      <p className="text-xs text-slate-600">Reste</p>
                      <p className="font-bold text-red-700">{formatPrice(totalReste, type)}</p>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
          {rows.length === 0 ? (
            <p className={EMPTY}>Aucune donnée pour cette période</p>
          ) : (
            <div className={TABLE_BOX}>
              <table className={`${MOBILE_CARDS} ${ROW_CARDS} w-full text-sm`}>
                <thead className={THEAD}>
                  <tr>
                    <th scope="col" className={TH}>Référence</th>
                    <th scope="col" className={TH}>Date</th>
                    <th scope="col" className={TH}>{cols.col3}</th>
                    <th scope="col" className={TH}>{cols.col4}</th>
                    <th scope="col" className={TH_END}>{cols.col5}</th>
                    {!hideReste && (
                      <>
                        <th scope="col" className={TH_END}>Montant Payé</th>
                        <th scope="col" className={TH_END}>Reste</th>
                      </>
                    )}
                    <th scope="col" className={TH}>Statut</th>
                  </tr>
                </thead>
                <tbody className="lg:divide-y lg:divide-slate-100">
                  {rows.map((r, i) => (
                    <tr key={r.id ?? i} className="lg:hover:bg-slate-50 transition-colors">
                      <td data-primary className={`${TD} font-semibold text-slate-900 break-words`}>{r.reference}</td>
                      <td data-label="Date" className={`${TD} whitespace-nowrap text-slate-700`}>{formatDate(r.created_at)}</td>
                      <td data-label={cols.col3} className={`${TD} text-slate-900 break-words`}>{r.client_nom}</td>
                      <td data-label={cols.col4} className={`${TD} text-slate-700`}>{r.vendeur ?? "—"}</td>
                      <td data-label={cols.col5} className={`${TD} text-right tabular-nums whitespace-nowrap font-bold text-slate-900`}>{formatPrice(Number(r.total), type)}</td>
                      {!hideReste && (
                        <>
                          <td data-label="Montant Payé" className={`${TD} text-right tabular-nums whitespace-nowrap font-semibold text-emerald-700`}>{formatPrice(Number(r.montant_paye), type)}</td>
                          <td data-label="Reste" className={`${TD} text-right tabular-nums whitespace-nowrap text-slate-700`}>{formatPrice(Number(r.reste), type)}</td>
                        </>
                      )}
                      <td data-label="Statut" className={`${TD} text-slate-700`}>
                        <StatutBadge statut={r.statut} statut_paiement={r.statut_paiement} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Onglet Tendance des ventes ───────────────────────────────────────────────

function TendanceVentesTab() {
  const [periode,  setPeriode]  = useState("mensuelle");
  const [annee,    setAnnee]    = useState(CURRENT_YEAR);
  const [data,     setData]     = useState<TendancesData | null>(null);
  const [loading,  setLoading]  = useState(false);
  const [errMsg,   setErrMsg]   = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErrMsg(null);
    try {
      const res  = await fetch(`/api/admin/tendances?periode=${periode}&annee=${annee}`);
      const json = await res.json();
      if (!res.ok || json.error) throw new Error(json.error ?? `HTTP ${res.status}`);
      setData(json as TendancesData);
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : "Erreur de chargement");
    } finally {
      setLoading(false);
    }
  }, [periode, annee]);

  useEffect(() => { load(); }, [load]);


  // Build comparaison chart data — safe access
  const comparaisonData = (data?.comparaison?.labels ?? []).map((label, i) => ({
    label,
    [String(annee - 1)]: data?.comparaison?.annee_precedente?.[i] ?? 0,
    [String(annee)]:     data?.comparaison?.annee_courante?.[i]   ?? 0,
  }));

  return (
    <div className="space-y-5">
      {/* Filters */}
      <div className={`${CARD} min-w-0 p-4 sm:p-5`}>
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-end gap-3">
          <div>
            <label className={LABEL}>Période</label>
            <Select aria-label="Période" value={periode} onChange={e => setPeriode(e.target.value)} className="w-full align-top [&>select]:h-11">
              <option value="mensuelle">Mensuelle</option>
              <option value="trimestrielle">Trimestrielle</option>
              <option value="annuelle">Annuelle</option>
            </Select>
          </div>
          <div>
            <label className={LABEL}>Année</label>
            <Select aria-label="Année" value={annee} onChange={e => setAnnee(Number(e.target.value))} className="w-full align-top [&>select]:h-11">
              {YEARS.map(y => <option key={y} value={y}>{y}</option>)}
            </Select>
          </div>
          <button onClick={load} disabled={loading}
            className={PRIMARY}>
            <BarChart2 className="w-4 h-4" />
            {loading ? "Chargement…" : "Appliquer"}
          </button>
        </div>
      </div>

      {loading && !data && (
        <Chargement />
      )}

      {errMsg && <Erreur message={errMsg} onRetry={() => load()} />}

      {data && !errMsg && (
        <>
          <Chiffres items={[
            { label: "Chiffre d'affaires", value: fmtPrice(data.stats.ca) },
            { label: "Nombre de ventes",   value: String(data.stats?.nb_ventes ?? 0) },
            { label: "Panier moyen",       value: fmtPrice(data.stats.panier_moyen) },
            { label: "Période",            value: String(data.stats.annee) },
          ]} />

          {/* Line chart — évolution */}
          <div className={`${CARD} min-w-0 p-4 sm:p-5`}>
            <h2 className="font-bold text-slate-900 mb-5">Évolution des ventes en {data.stats.annee}</h2>
            <ResponsiveContainer width="100%" height={300}>
              <LineChart data={data.evolution} margin={{ top: 5, right: 20, left: 10, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: "#475569" }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={fmtAxis} tick={{ fontSize: 11, fill: "#475569" }} axisLine={false} tickLine={false} />
                <Tooltip
                  formatter={(v, name) => [fmtPrice(Number(v) || 0), String(name)]}
                  labelStyle={{ color: "#1e293b", fontWeight: 600 }}
                  contentStyle={{ borderRadius: "10px", border: "none", boxShadow: "0 4px 16px rgba(15,23,42,.15)", fontSize: "12px" }}
                />
                <Legend wrapperStyle={{ fontSize: "12px", paddingTop: "16px" }} />
                <Line type="monotone" dataKey="ca"           name="Chiffre d'affaires (FCFA)" stroke="#065f46" strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} />
                <Line type="monotone" dataKey="panier_moyen" name="Panier moyen (FCFA)"       stroke="#f59e0b" strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} />
                <Line type="monotone" dataKey="montant_paye" name="Montant payé (FCFA)"       stroke="#34d399" strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>

          {/* Details table */}
          <div>
            <h2 className="font-bold text-slate-900 mb-3">Détails par période</h2>
            {data.details.length === 0 ? (
              <p className={EMPTY}>Aucune donnée pour cette période</p>
            ) : (
              <div className={TABLE_BOX}>
                <table className={`${MOBILE_CARDS} ${ROW_CARDS} w-full text-sm`}>
                  <thead className={THEAD}>
                    <tr>
                      <th scope="col" className={TH}>Période</th>
                      <th scope="col" className={TH_END}>Nombre de ventes</th>
                      <th scope="col" className={TH_END}>Chiffre d&apos;affaires</th>
                      <th scope="col" className={TH_END}>Panier moyen</th>
                      <th scope="col" className={TH_END}>Montant payé</th>
                    </tr>
                  </thead>
                  <tbody className="lg:divide-y lg:divide-slate-100">
                    {data.details.map((d, i) => (
                      <tr key={i} className="lg:hover:bg-slate-50 transition-colors">
                        <td data-primary className={`${TD} font-semibold text-slate-900 break-words`}>{d.periode}</td>
                        <td data-label="Nombre de ventes" className={`${TD} text-right tabular-nums whitespace-nowrap text-slate-700`}>{d.nb_ventes}</td>
                        <td data-label="Chiffre d'affaires" className={`${TD} text-right tabular-nums whitespace-nowrap text-slate-700`}>{fmtPrice(d.ca)}</td>
                        <td data-label="Panier moyen" className={`${TD} text-right tabular-nums whitespace-nowrap text-slate-700`}>{fmtPrice(d.panier_moyen)}</td>
                        <td data-label="Montant payé" className={`${TD} text-right tabular-nums whitespace-nowrap font-semibold text-emerald-700`}>{fmtPrice(d.montant_paye)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Top produits + Méthodes paiement */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {/* Top 5 produits */}
            <div className={`${CARD} min-w-0 p-4 sm:p-5`}>
              <h2 className="font-bold text-slate-900 mb-4">Top 5 des produits en {data.stats.annee}</h2>
              {data.top_produits.length === 0 ? (
                <p className="text-slate-600 text-sm">Aucune donnée</p>
              ) : (
                <div className="space-y-4">
                  {data.top_produits.slice(0, 5).map((p, i) => (
                    <div key={i} className="space-y-1.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-8 h-8 rounded-[8px] bg-slate-200/70 flex items-center justify-center shrink-0">
                            <Package className="w-4 h-4 text-slate-600" />
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 text-sm leading-snug break-words">{p.nom}</p>
                            <p className="text-xs text-slate-600">{p.quantite} unités vendues</p>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="font-bold text-slate-900 text-sm">{fmtPrice(p.ca)}</p>
                          <p className="text-xs text-slate-600">{p.pourcentage}%</p>
                        </div>
                      </div>
                      {/* Progress bar */}
                      <div className="h-1 bg-slate-100 rounded-full overflow-hidden ml-11">
                        <div
                          className="h-full bg-emerald-800 rounded-full"
                          style={{ width: `${Math.min(p.pourcentage, 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Méthodes de paiement — liste + donut */}
            <div className={`${CARD} min-w-0 p-4 sm:p-5`}>
              <h2 className="font-bold text-slate-900 mb-4">Méthodes de paiement en {data.stats.annee}</h2>
              {data.methodes_paiement.length === 0 ? (
                <p className="text-slate-600 text-sm">Aucune donnée</p>
              ) : (
                <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
                  {/* Donut */}
                  <div className="w-[160px] h-[160px] shrink-0">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={data.methodes_paiement} dataKey="montant" nameKey="methode"
                          cx="50%" cy="50%" innerRadius={45} outerRadius={72}>
                          {data.methodes_paiement.map((_, i) => (
                            <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(v, name) => [fmtPrice(Number(v) || 0), String(name)]}
                          contentStyle={{ borderRadius: "10px", border: "none", boxShadow: "0 4px 16px rgba(15,23,42,.15)", fontSize: "12px" }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  {/* Liste détaillée */}
                  <div className="flex-1 space-y-3 min-w-52">
                    {data.methodes_paiement.map((m, i) => (
                      <div key={i} className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: CHART_COLORS[i % CHART_COLORS.length] }} />
                          <p className="text-sm text-slate-700 truncate">{m.methode}</p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-sm font-semibold text-slate-900">{fmtPrice(m.montant)}</p>
                          <p className="text-xs text-slate-600">({m.nb_ventes} ventes)</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Comparaison année précédente */}
          <div className={`${CARD} min-w-0 p-4 sm:p-5`}>
            <h2 className="font-bold text-slate-900 mb-5">
              {annee} comparée à {annee - 1}
            </h2>
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={comparaisonData} margin={{ top: 5, right: 20, left: 10, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: "#475569" }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={fmtAxis} tick={{ fontSize: 11, fill: "#475569" }} axisLine={false} tickLine={false} />
                <Tooltip
                  formatter={(v, name) => [fmtPrice(Number(v) || 0), String(name)]}
                  labelStyle={{ color: "#1e293b", fontWeight: 600 }}
                  contentStyle={{ borderRadius: "10px", border: "none", boxShadow: "0 4px 16px rgba(15,23,42,.15)", fontSize: "12px" }}
                />
                <Legend wrapperStyle={{ fontSize: "12px", paddingTop: "16px" }} />
                <Bar dataKey={String(annee - 1)} name={String(annee - 1)} fill="#cbd5e1" radius={[4, 4, 0, 0]} />
                <Bar dataKey={String(annee)}     name={String(annee)}     fill="#065f46" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </div>
  );
}

// ─── Onglet Performance produit ───────────────────────────────────────────────

function todayStr() { return new Date().toISOString().slice(0, 10); }
function firstOfMonthStr() {
  const d = new Date(); d.setDate(1);
  return d.toISOString().slice(0, 10);
}

function fmtDateLabel(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "short" });
}

function PerformanceProduitTab() {
  const [dateDebut, setDateDebut] = useState(firstOfMonthStr());
  const [dateFin,   setDateFin]   = useState(todayStr());
  const [top,       setTop]       = useState("10");
  const [data,      setData]      = useState<PerfData | null>(null);
  const [loading,   setLoading]   = useState(false);
  const [errMsg,    setErrMsg]    = useState<string | null>(null);

  const load = useCallback(async (dd = dateDebut, df = dateFin, t = top) => {
    setLoading(true);
    setErrMsg(null);
    try {
      const res  = await fetch(`/api/admin/performance-produits?date_debut=${dd}&date_fin=${df}&top=${t}`);
      const json = await res.json();
      if (!res.ok || json.error) throw new Error(json.error ?? `HTTP ${res.status}`);
      setData(json as PerfData);
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : "Erreur de chargement");
    } finally {
      setLoading(false);
    }
  }, [dateDebut, dateFin, top]);

  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function reset() {
    const dd = firstOfMonthStr(); const df = todayStr(); const t = "10";
    setDateDebut(dd); setDateFin(df); setTop(t);
    load(dd, df, t);
  }

  // Build comparative chart data
  const comparativeData = (data?.produits ?? []).map(p => ({
    nom:         p.nom.length > 14 ? p.nom.slice(0, 14) + "…" : p.nom,
    ca:          p.ca,
    marge_brute: p.marge_brute,
    taux_marge:  p.taux_marge,
  }));

  const evolutionData = (data?.evolution ?? []).map(e => ({
    ...e,
    label: fmtDateLabel(e.date),
  }));


  return (
    <div className="space-y-5">
      {/* Filters */}
      <div className={`${CARD} min-w-0 p-4 sm:p-5`}>
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-end gap-3">
          <div>
            <label className={LABEL}>Date de début</label>
            <input aria-label="Date de début" type="date" value={dateDebut} onChange={e => setDateDebut(e.target.value)} className={INPUT} />
          </div>
          <div>
            <label className={LABEL}>Date de fin</label>
            <input aria-label="Date de fin" type="date" value={dateFin} onChange={e => setDateFin(e.target.value)} className={INPUT} />
          </div>
          <div className="max-sm:col-span-2">
            <label className={LABEL}>Nombre de produits</label>
            <Select aria-label="Nombre de produits" value={top} onChange={e => setTop(e.target.value)} className="w-full align-top [&>select]:h-11">
              <option value="5">Top 5</option>
              <option value="10">Top 10</option>
              <option value="20">Top 20</option>
              <option value="50">Top 50</option>
            </Select>
          </div>
          <button onClick={() => load()} disabled={loading}
            className={`${PRIMARY} max-sm:col-span-2`}>
            <Filter className="w-4 h-4" />
            {loading ? "Chargement…" : "Appliquer les filtres"}
          </button>
          <button onClick={reset} disabled={loading}
            className={`${SECONDARY} max-sm:col-span-2`}>
            <RotateCcw className="w-4 h-4" />
            Réinitialiser
          </button>
        </div>
      </div>

      {loading && !data && (
        <Chargement />
      )}

      {errMsg && <Erreur message={errMsg} onRetry={() => load()} />}

      {data && !errMsg && (
        <>
          <Chiffres items={[
            { label: "Chiffre d'affaires", value: fmtPrice(data.stats?.ca ?? 0) },
            { label: "Marge brute",        value: fmtPrice(data.stats?.marge_brute ?? 0) },
            { label: "Quantité vendue",    value: String(data.stats?.quantite_vendue ?? 0) },
            { label: "Produits analysés",  value: String(data.stats?.nb_produits ?? 0) },
          ]} />

          {/* Charts row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {/* Évolution des ventes par produit — dual-axis */}
            <div className={`${CARD} min-w-0 p-4 sm:p-5`}>
              <h2 className="font-bold text-slate-900 mb-5">Évolution des ventes par produit</h2>
              {evolutionData.length === 0 ? (
                <p className="text-slate-600 text-sm text-center py-10">Aucune donnée</p>
              ) : (
                <ResponsiveContainer width="100%" height={280}>
                  <ComposedChart data={evolutionData} margin={{ top: 5, right: 30, left: 10, bottom: 5 }}>
                    <defs>
                      <linearGradient id="gradQty" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%"  stopColor="#065f46" stopOpacity={0.15} />
                        <stop offset="95%" stopColor="#065f46" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="gradCA" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%"  stopColor="#34d399" stopOpacity={0.15} />
                        <stop offset="95%" stopColor="#34d399" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#475569" }} axisLine={false} tickLine={false} />
                    <YAxis yAxisId="qty" orientation="left"  tick={{ fontSize: 11, fill: "#475569" }} axisLine={false} tickLine={false} />
                    <YAxis yAxisId="ca"  orientation="right" tickFormatter={v => fmtAxis(v) + " FCFA"} tick={{ fontSize: 11, fill: "#475569" }} axisLine={false} tickLine={false} />
                    <Tooltip
                      formatter={(v, name) => name === "Quantité vendue" ? [v, name] : [fmtPrice(Number(v)), name]}
                      labelStyle={{ color: "#1e293b", fontWeight: 600 }}
                      contentStyle={{ borderRadius: "10px", border: "none", boxShadow: "0 4px 16px rgba(15,23,42,.15)", fontSize: "12px" }}
                    />
                    <Legend wrapperStyle={{ fontSize: "12px", paddingTop: "12px" }} />
                    <Area yAxisId="qty" type="monotone" dataKey="quantite" name="Quantité vendue"
                      stroke="#065f46" strokeWidth={2} fill="url(#gradQty)" dot={{ r: 3 }} activeDot={{ r: 5 }} />
                    <Area yAxisId="ca"  type="monotone" dataKey="ca" name="Chiffre d'affaires (FCFA)"
                      stroke="#34d399" strokeWidth={2} fill="url(#gradCA)" dot={{ r: 3 }} activeDot={{ r: 5 }} />
                  </ComposedChart>
                </ResponsiveContainer>
              )}
            </div>

            {/* Performance comparative */}
            <div className={`${CARD} min-w-0 p-4 sm:p-5`}>
              <h2 className="font-bold text-slate-900 mb-5">Performance comparative des produits</h2>
              {comparativeData.length === 0 ? (
                <p className="text-slate-600 text-sm text-center py-10">Aucune donnée</p>
              ) : (
                <ResponsiveContainer width="100%" height={280}>
                  <ComposedChart data={comparativeData} margin={{ top: 5, right: 30, left: 10, bottom: 60 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                    <XAxis dataKey="nom" tick={{ fontSize: 10, fill: "#475569" }} axisLine={false} tickLine={false}
                      angle={-45} textAnchor="end" interval={0} />
                    <YAxis yAxisId="montant" orientation="left" tickFormatter={v => fmtAxis(v) + " FCFA"}
                      tick={{ fontSize: 10, fill: "#475569" }} axisLine={false} tickLine={false} />
                    <YAxis yAxisId="taux" orientation="right" tickFormatter={v => v + "%"}
                      tick={{ fontSize: 10, fill: "#475569" }} axisLine={false} tickLine={false} domain={[0, 200]} />
                    <Tooltip
                      formatter={(v, name) => name === "Taux de marge (%)" ? [v + "%", name] : [fmtPrice(Number(v)), name]}
                      labelStyle={{ color: "#1e293b", fontWeight: 600 }}
                      contentStyle={{ borderRadius: "10px", border: "none", boxShadow: "0 4px 16px rgba(15,23,42,.15)", fontSize: "11px" }}
                    />
                    <Legend verticalAlign="top" wrapperStyle={{ fontSize: "12px", paddingBottom: "12px" }} />
                    <Bar yAxisId="montant" dataKey="ca"          name="Chiffre d'affaires (FCFA)" fill="#065f46" radius={[3, 3, 0, 0]} />
                    <Bar yAxisId="montant" dataKey="marge_brute" name="Marge brute (FCFA)"        fill="#6ee7b7" radius={[3, 3, 0, 0]} />
                    <Line yAxisId="taux"  dataKey="taux_marge"  name="Taux de marge (%)"
                      stroke="#f59e0b" strokeWidth={2} dot={{ r: 3 }} strokeDasharray="4 2" />
                  </ComposedChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          {/* Tableau détail */}
          <div>
            <h2 className="font-bold text-slate-900 mb-3">Détail des performances produits</h2>
            {data.produits.length === 0 ? (
              <p className={EMPTY}>Aucun produit vendu sur cette période</p>
            ) : (
              <div className={TABLE_BOX}>
                <table className={`${MOBILE_CARDS} ${ROW_CARDS} w-full text-sm`}>
                  <thead className={THEAD}>
                    <tr>
                      <th scope="col" className={TH}>Produit</th>
                      <th scope="col" className={TH}>Référence</th>
                      <th scope="col" className={TH_END}>Prix</th>
                      <th scope="col" className={TH_END}>Quantité vendue</th>
                      <th scope="col" className={TH_END}>Chiffre d&apos;affaires</th>
                      <th scope="col" className={TH_END}>Marge brute</th>
                      <th scope="col" className={TH_END}>Taux de marge</th>
                      <th scope="col" className={TH_END}>Ventes</th>
                    </tr>
                  </thead>
                  <tbody className="lg:divide-y lg:divide-slate-100">
                    {data.produits.map((p, i) => (
                      <tr key={i} className="lg:hover:bg-slate-50 transition-colors">
                        <td data-primary className={`${TD} font-semibold text-slate-900 break-words`}>{p.nom}</td>
                        <td data-label="Référence" className={`${TD} text-slate-700`}>{p.reference}</td>
                        <td data-label="Prix" className={`${TD} text-right tabular-nums whitespace-nowrap text-slate-700`}>{fmtPrice(p.prix)}</td>
                        <td data-label="Quantité vendue" className={`${TD} text-right tabular-nums whitespace-nowrap text-slate-700`}>{p.quantite}</td>
                        <td data-label="Chiffre d'affaires" className={`${TD} text-right tabular-nums whitespace-nowrap font-bold text-slate-900`}>{fmtPrice(p.ca)}</td>
                        <td data-label="Marge brute" className={`${TD} text-right tabular-nums whitespace-nowrap font-semibold text-emerald-700`}>{fmtPrice(p.marge_brute)}</td>
                        <td data-label="Taux de marge" className={`${TD} text-right tabular-nums whitespace-nowrap text-slate-700`}>
                          <Tag label={`${p.taux_marge} %`} color={p.taux_marge >= 50 ? GREEN : p.taux_marge >= 20 ? AMBER : RED} />
                        </td>
                        <td data-label="Ventes" className={`${TD} text-right tabular-nums whitespace-nowrap text-slate-700`}>{p.nb_ventes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

const TABS: { key: Tab; label: string }[] = [
  { key: "rapports",    label: "Rapports" },
  { key: "tendances",   label: "Tendance des ventes" },
  { key: "performance", label: "Performance produit" },
];

export default function BoutiqueStatsManager() {
  const [activeTab, setActiveTab] = useState<Tab>("rapports");

  return (
    <div className="space-y-5">
      <PageHeader title="Statistiques" />

      <TabBar tabs={TABS} active={activeTab} onChange={k => setActiveTab(k as Tab)} />

      {/* Tab content */}
      {activeTab === "rapports"    && <RapportsTab />}
      {activeTab === "tendances"   && <TendanceVentesTab />}
      {activeTab === "performance" && <PerformanceProduitTab />}
    </div>
  );
}
