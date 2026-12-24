"use client";

import { useState, useEffect, useCallback } from "react";
import { Check, Eye, Loader2, Package, Pencil, Search, UserCheck, UserX } from "lucide-react";
import PageHeader from "@/components/admin/PageHeader";
import TabBar     from "@/components/admin/TabBar";
import Fenetre, { Boutons, Chargement, Erreur } from "@/components/admin/Fenetre";
import RowMenu, { ICON_BUTTON } from "@/components/admin/RowMenu";
import { AMBER, GREEN, GREY, Tag } from "@/components/admin/VentesTable";
import { EMPTY, INPUT, LABEL, PRIMARY, ROW_CARDS, SECONDARY, TABLE_BOX, TD, TH, TH_END, THEAD } from "@/components/admin/ui";
import { formatPrice } from "@/lib/utils";
import { MOBILE_CARDS } from "./mobileCards";

// ─── Types ────────────────────────────────────────────────────────────────────

interface Commercial {
  id:                     number;
  nom:                    string;
  email:                  string;
  telephone:              string | null;
  taux_commission:        number;
  actif:                  number;
  nb_produits:            number;
  nb_ventes:              number;
  total_commissions:      number;
  commissions_en_attente: number;
  created_at:             string;
}

interface Commission {
  id:               number;
  commercial_id:    number;
  commercial_nom:   string;
  commercial_email: string;
  facture_id:       number | null;
  montant:          number;
  statut:           "en_attente" | "paye";
  note:             string | null;
  created_at:       string;
  paid_at:          string | null;
}

interface Stats {
  commerciaux_actifs:      number;
  ventes_total:            number;
  commissions_total:       number;
  commissions_payees:      number;
  commissions_en_attente:  number;
}

interface Produit { id: number; nom: string }

// ─── Modal Formulaire Commercial ─────────────────────────────────────────────

function FormModal({ commercial, onClose, onSaved }: {
  commercial: Partial<Commercial> | null;
  onClose:    () => void;
  onSaved:    () => void;
}) {
  const isEdit = !!commercial?.id;
  const [form, setForm] = useState({
    nom:             commercial?.nom             ?? "",
    email:           commercial?.email           ?? "",
    telephone:       commercial?.telephone       ?? "",
    taux_commission: Number(commercial?.taux_commission ?? 5),
  });
  const [saving, setSaving] = useState(false);
  const [error,  setError]  = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.nom.trim() || !form.email.trim()) { setError("Nom et email requis"); return; }
    setSaving(true); setError("");
    const url    = isEdit ? `/api/admin/commerciaux/${commercial!.id}` : "/api/admin/commerciaux";
    const method = isEdit ? "PATCH" : "POST";
    const res    = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
    const data   = await res.json();
    setSaving(false);
    if (!res.ok) { setError(data.error ?? "Erreur"); return; }
    onSaved(); onClose();
  }

  return (
    <Fenetre title={isEdit ? "Modifier le commercial" : "Ajouter un commercial"} subtitle={isEdit ? commercial?.nom : undefined} busy={saving} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <label className={LABEL}>
          Nom complet
          <input value={form.nom} onChange={e => setForm(f => ({ ...f, nom: e.target.value }))} placeholder="Nom et prénom" className={`${INPUT} mt-1.5 font-normal`} />
        </label>
        <label className={LABEL}>
          Email
          <input type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} placeholder="nom@exemple.com" className={`${INPUT} mt-1.5 font-normal`} />
        </label>
        <label className={LABEL}>
          Téléphone
          <input type="tel" value={form.telephone ?? ""} onChange={e => setForm(f => ({ ...f, telephone: e.target.value }))} placeholder="Facultatif" className={`${INPUT} mt-1.5 font-normal`} />
        </label>
        <label className={LABEL}>
          Taux de commission (%)
          <input type="number" min="0" max="100" step="0.5" value={form.taux_commission} onChange={e => setForm(f => ({ ...f, taux_commission: parseFloat(e.target.value) || 0 }))} className={`${INPUT} mt-1.5 font-normal`} />
        </label>
        {error && <Erreur message={error} />}
        <Boutons label={isEdit ? "Enregistrer" : "Ajouter"} saving={saving} onClose={onClose} />
      </form>
    </Fenetre>
  );
}

// ─── Modal Gérer Produits ─────────────────────────────────────────────────────

function ProduitsModal({ commercial, onClose, onSaved }: {
  commercial: Commercial;
  onClose:    () => void;
  onSaved:    () => void;
}) {
  const [allProduits,      setAllProduits]      = useState<Produit[]>([]);
  const [selectedIds,      setSelectedIds]      = useState<Set<number>>(new Set());
  const [search,           setSearch]           = useState("");
  const [loading,          setLoading]          = useState(true);
  const [saving,           setSaving]           = useState(false);
  const [error,            setError]            = useState("");

  useEffect(() => {
    Promise.all([
      fetch("/api/admin/products?limit=500").then(r => r.json()),
      fetch(`/api/admin/commerciaux/${commercial.id}/produits`).then(r => r.json()),
    ]).then(([allRes, assignedRes]) => {
      setAllProduits(allRes.products ?? []);
      setSelectedIds(new Set((assignedRes.items ?? []).map((p: Produit) => p.id)));
      setLoading(false);
    });
  }, [commercial.id]);

  function toggle(id: number) {
    setSelectedIds(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  async function save() {
    setSaving(true);
    setError("");
    const res = await fetch(`/api/admin/commerciaux/${commercial.id}/produits`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ produit_ids: [...selectedIds] }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) { setError("Les produits n'ont pas été enregistrés. Réessayez."); return; }
    onSaved(); onClose();
  }

  const filtered = allProduits.filter(p => p.nom.toLowerCase().includes(search.toLowerCase()));

  return (
    <Fenetre title={`Produits de ${commercial.nom}`} subtitle={`${selectedIds.size} sélectionné${selectedIds.size > 1 ? "s" : ""}`} busy={saving} onClose={onClose}>
      <div className="relative">
        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 pointer-events-none" />
        <input aria-label="Rechercher un produit" placeholder="Rechercher un produit" value={search} onChange={e => setSearch(e.target.value)} className={`${INPUT} pl-10`} />
      </div>
      <div className="my-3 h-72 max-h-[45dvh] overflow-y-auto">
        {loading ? (
          <Loader2 className="w-6 h-6 my-12 mx-auto animate-spin text-slate-500" aria-label="Chargement" />
        ) : filtered.length === 0 ? (
          <p className="py-12 text-center text-sm text-slate-600">Aucun produit trouvé</p>
        ) : filtered.map(p => (
          <label key={p.id} className="flex items-center gap-3 min-h-11 px-2 py-1.5 rounded-[10px] hover:bg-slate-100 cursor-pointer">
            <input type="checkbox" className="w-5 h-5 shrink-0 accent-emerald-800" checked={selectedIds.has(p.id)} onChange={() => toggle(p.id)} />
            <span className="min-w-0 text-sm text-slate-900 leading-snug break-words">{p.nom}</span>
          </label>
        ))}
      </div>
      {error && <Erreur message={error} />}
      <Boutons label="Enregistrer" saving={saving} disabled={loading} onClick={save} onClose={onClose} />
    </Fenetre>
  );
}

// ─── Composant principal ──────────────────────────────────────────────────────

type Tab = "commerciaux" | "commissions" | "acces";

const TABS = [
  { key: "commerciaux", label: "Commerciaux" },
  { key: "commissions", label: "Commissions" },
  { key: "acces",       label: "Accès produits" },
];

/** Figures at the top of a tab: the first one stands out */
function Chiffres({ items }: { items: { label: string; value: string | number }[] }) {
  return (
    <div className={`grid grid-cols-2 gap-2 sm:gap-3 ${items.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
      {items.map((item, i) => (
        <div key={item.label} className={`min-w-0 p-3 sm:p-4 rounded-[12px] shadow-sm ${i === 0 ? "bg-emerald-800 text-white" : "bg-white"} ${i === 0 && items.length === 3 ? "max-lg:col-span-2" : ""}`}>
          <p className={`text-xs font-medium ${i === 0 ? "text-emerald-100" : "text-slate-600"}`}>{item.label}</p>
          <p className="mt-1 text-lg sm:text-xl font-bold tabular-nums whitespace-nowrap">{item.value}</p>
        </div>
      ))}
    </div>
  );
}

export default function CommerciauxManager() {
  const [tab,          setTab]          = useState<Tab>("commerciaux");
  const [commerciaux,  setCommerciaux]  = useState<Commercial[]>([]);
  const [commissions,  setCommissions]  = useState<Commission[]>([]);
  const [stats,        setStats]        = useState<Stats | null>(null);
  const [loading,      setLoading]      = useState(true);
  const [search,       setSearch]       = useState("");
  const [formModal,    setFormModal]    = useState<Partial<Commercial> | null | false>(false);
  const [prodModal,    setProdModal]    = useState<Commercial | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, cmRes, sRes] = await Promise.all([
        fetch("/api/admin/commerciaux").then(r => r.json()),
        fetch("/api/admin/commerciaux/commissions").then(r => r.json()),
        fetch("/api/admin/commerciaux/stats").then(r => r.json()),
      ]);
      setCommerciaux(cRes.items ?? []);
      setCommissions(cmRes.items ?? []);
      setStats(sRes ?? null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function toggleActif(c: Commercial) {
    await fetch(`/api/admin/commerciaux/${c.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...c, actif: c.actif ? 0 : 1 }),
    });
    load();
  }

  async function payerCommission(id: number) {
    await fetch(`/api/admin/commerciaux/commissions/${id}`, { method: "PATCH" });
    load();
  }

  const filteredCommerciaux = commerciaux.filter(c =>
    c.nom.toLowerCase().includes(search.toLowerCase()) ||
    c.email.toLowerCase().includes(search.toLowerCase())
  );

  const table = `${MOBILE_CARDS} ${ROW_CARDS} w-full text-sm`;
  const body  = "lg:divide-y lg:divide-slate-100";
  const row   = "lg:hover:bg-slate-50 transition-colors";

  const commerciauxTab = () => (
    <>
      <Chiffres items={[
        { label: "Commissions totales", value: formatPrice(stats?.commissions_total ?? 0) },
        { label: "Commerciaux actifs",  value: stats?.commerciaux_actifs ?? 0 },
        { label: "Ventes",              value: stats?.ventes_total ?? 0 },
        { label: "Chiffre d'affaires",  value: formatPrice(0) },
      ]} />
      {filteredCommerciaux.length === 0 ? <p className={EMPTY}>Aucun commercial trouvé</p> : (
        <div className={TABLE_BOX}>
          <table className={table}>
            <thead className={THEAD}>
              <tr>
                <th scope="col" className={TH}>Commercial</th>
                <th scope="col" className={TH_END}>Ventes</th>
                <th scope="col" className={TH_END}>Commissions</th>
                <th scope="col" className={TH_END}>Taux</th>
                <th scope="col" className={TH}>Statut</th>
                <th scope="col" className={TH_END}>Actions</th>
              </tr>
            </thead>
            <tbody className={body}>
              {filteredCommerciaux.map(c => (
                <tr key={c.id} className={row}>
                  <td data-primary className={TD}><p className="font-semibold text-slate-900 break-words">{c.nom}</p><p className="text-[13px] text-slate-600 break-all">{c.email}</p></td>
                  <td data-label="Ventes" className={`${TD} text-right tabular-nums text-slate-700`}>{c.nb_ventes}</td>
                  <td data-label="Commissions" className={`${TD} text-right font-bold tabular-nums whitespace-nowrap text-slate-900`}>{formatPrice(c.total_commissions)}</td>
                  <td data-label="Taux" className={`${TD} text-right tabular-nums text-slate-700`}>{Number(c.taux_commission).toFixed(2)} %</td>
                  <td data-label="Statut" className={TD}><Tag label={c.actif ? "Actif" : "Inactif"} color={c.actif ? GREEN : GREY} /></td>
                  <td data-actions className="px-2 py-2">
                    <div className="flex items-center justify-end gap-0.5">
                      <button type="button" onClick={() => setProdModal(c)} aria-label={`Voir les produits de ${c.nom}`} title="Voir les produits" className={ICON_BUTTON}><Eye className="w-4 h-4" /></button>
                      <RowMenu name={c.nom} overline="Commercial" title={c.nom} amount={`${Number(c.taux_commission)} %`} actions={[
                        { label: "Modifier", icon: Pencil, run: () => setFormModal(c) },
                        c.actif
                          ? { label: "Désactiver", icon: UserX, run: () => toggleActif(c), danger: true }
                          : { label: "Activer", icon: UserCheck, run: () => toggleActif(c) },
                      ]} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );

  const commissionsTab = () => (
    <>
      <Chiffres items={[
        { label: "Total des commissions", value: formatPrice(stats?.commissions_total ?? 0) },
        { label: "Payées",                value: formatPrice(stats?.commissions_payees ?? 0) },
        { label: "En attente",            value: formatPrice(stats?.commissions_en_attente ?? 0) },
      ]} />
      {commissions.length === 0 ? <p className={EMPTY}>Aucune commission enregistrée</p> : (
        <div className={TABLE_BOX}>
          <table className={table}>
            <thead className={THEAD}>
              <tr>
                <th scope="col" className={TH}>Commercial</th>
                <th scope="col" className={TH}>Date</th>
                <th scope="col" className={TH_END}>Montant</th>
                <th scope="col" className={TH}>Statut</th>
                <th scope="col" className={TH_END}>Actions</th>
              </tr>
            </thead>
            <tbody className={body}>
              {commissions.map(cm => (
                <tr key={cm.id} className={row}>
                  <td data-primary className={TD}><p className="font-semibold text-slate-900 break-words">{cm.commercial_nom}</p><p className="text-[13px] text-slate-600 break-all">{cm.commercial_email}</p></td>
                  <td data-label="Date" className={`${TD} text-slate-600`}>{new Date(cm.created_at).toLocaleDateString("fr-FR")}</td>
                  <td data-label="Montant" className={`${TD} text-right font-bold tabular-nums whitespace-nowrap text-slate-900`}>{formatPrice(cm.montant)}</td>
                  <td data-label="Statut" className={TD}><Tag label={cm.statut === "paye" ? "Payée" : "En attente"} color={cm.statut === "paye" ? GREEN : AMBER} /></td>
                  <td data-actions className={`${TD} text-right`}>
                    {cm.statut === "en_attente" && <button type="button" onClick={() => payerCommission(cm.id)} className={`${PRIMARY} max-lg:w-full`}><Check className="w-4 h-4" /> Marquer payée</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );

  const accesTab = () => commerciaux.length === 0 ? <p className={EMPTY}>Aucun commercial</p> : (
    <div className={TABLE_BOX}>
      <table className={table}>
        <thead className={THEAD}>
          <tr>
            <th scope="col" className={TH}>Commercial</th>
            <th scope="col" className={TH}>Email</th>
            <th scope="col" className={TH}>Produits attribués</th>
            <th scope="col" className={TH_END}>Actions</th>
          </tr>
        </thead>
        <tbody className={body}>
          {commerciaux.map(c => (
            <tr key={c.id} className={row}>
              <td data-primary className={`${TD} font-semibold text-slate-900`}>{c.nom}</td>
              <td data-label="Email" className={`${TD} text-slate-600 break-all`}>{c.email}</td>
              <td data-label="Produits attribués" className={`${TD} text-slate-700`}>{c.nb_produits === 0 ? "Aucun" : c.nb_produits}</td>
              <td data-actions className={`${TD} text-right`}>
                <button type="button" onClick={() => setProdModal(c)} className={`${SECONDARY} max-lg:w-full`}><Package className="w-4 h-4" /> Gérer les produits</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  // ─── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="space-y-5">
      <PageHeader
        title="Commerciaux"
        searchValue={tab === "commerciaux" ? search : undefined}
        onSearchChange={tab === "commerciaux" ? setSearch : undefined}
        onSearch={tab === "commerciaux" ? e => e.preventDefault() : undefined}
        searchPlaceholder="Nom, email"
        ctaLabel="Ajouter un commercial"
        ctaShortLabel="Commercial"
        onCtaClick={() => setFormModal({})}
      />

      <TabBar tabs={TABS} active={tab} onChange={k => { setTab(k as Tab); setSearch(""); }} />

      {loading && !stats ? <Chargement /> : (
        <div aria-busy={loading} className={`space-y-4 transition-opacity ${loading ? "opacity-50" : ""}`}>
          {tab === "commerciaux" ? commerciauxTab() : tab === "commissions" ? commissionsTab() : accesTab()}
        </div>
      )}

      {formModal !== false && <FormModal commercial={formModal} onClose={() => setFormModal(false)} onSaved={load} />}
      {prodModal && <ProduitsModal commercial={prodModal} onClose={() => setProdModal(null)} onSaved={load} />}
    </div>
  );
}
