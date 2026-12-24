"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, ChevronLeft, Loader2, MapPin, Minus, Plus, Search, Truck, UserCheck, X } from "lucide-react";
import type { BoutiqueStockItem } from "@/lib/admin-db";
import { formatPrice } from "@/lib/utils";
import EcheancePicker, { dateInDays } from "@/components/admin/EcheancePicker";
import { AMBER, MODES, Tag } from "@/components/admin/VentesTable";

interface VenteItem {
  produit_id:    number;
  nom:           string;
  reference:     string;
  prix_unitaire: number;
  stock_dispo:   number;
  qty:           number;
  item_key:      string;
  variant_id?:   number;
  variant_nom?:  string;
}

interface Client { id: number; nom: string; telephone: string | null }
interface Dette  { montant: number; factures: number; jours_retard: number; depuis: string | null }

/** Message shown by the sales list after a sale is saved. */
export const VENTE_FLASH_KEY = "vente-flash";

const MODES_PAIEMENT = ["especes", "mix_by_yas", "moov_money", "virement_bancaire"];
const STATUTS_PAIEMENT = [
  { value: "paye_total", label: "Payé" },
  { value: "acompte",    label: "Acompte" },
  { value: "non_paye",   label: "Non payé" },
];

const CARD  = "min-w-0 bg-white rounded-[12px] shadow-sm";
// 16px text: iPhones zoom in on smaller fields
const FIELD = "w-full px-3.5 rounded-[10px] bg-slate-200/70 text-base text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-600";
const LABEL = "block mb-1.5 text-sm font-semibold text-slate-700";
const ICON  = "shrink-0 inline-flex items-center justify-center rounded-[10px] text-slate-600 hover:bg-slate-200/70 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:opacity-30";
const MENU  = "absolute left-0 right-0 top-full mt-1 z-10 max-h-72 overflow-y-auto bg-white rounded-[12px] shadow-xl ring-1 ring-slate-200";

/** Sale confirmations and reminders need a full 8-digit number. */
const hasFullPhone = (tel: string | null) => (tel ?? "").replace(/\D/g, "").length >= 8;
const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const itemKey   = (p: BoutiqueStockItem) => `${p.produit_id}_v${p.variant_id ?? 0}`;

function Choice({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick}
      className={`min-h-11 px-2 inline-flex items-center justify-center gap-1.5 rounded-[10px] text-sm font-semibold leading-tight transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${active ? "bg-emerald-100 text-emerald-800" : "bg-slate-200/70 text-slate-700 hover:bg-slate-200"}`}>
      {children}
    </button>
  );
}

function MapPreview({ url }: { url: string }) {
  const match = url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (match) {
    const lat = parseFloat(match[1]), lng = parseFloat(match[2]), d = 0.005;
    const src = `https://www.openstreetmap.org/export/embed.html?bbox=${lng - d},${lat - d},${lng + d},${lat + d}&layer=mapnik&marker=${lat},${lng}`;
    return <iframe src={src} className="mt-2 w-full h-44 rounded-[10px]" style={{ border: 0 }} loading="lazy" title="Localisation" />;
  }
  if (!url.startsWith("http")) return null;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer"
      className="mt-2 h-11 flex items-center justify-center gap-2 rounded-[10px] bg-slate-200/70 text-slate-700 text-sm font-semibold hover:bg-slate-200 transition-colors">
      <MapPin className="w-4 h-4" /> Voir le lieu
    </a>
  );
}

const EMPTY = {
  clientNom: "", clientTel: "",
  avecLivraison: false, adresseLivraison: "", contactLivraison: "", lienLocalisation: "",
  modePaiement: "especes", statutPaiement: "paye_total", montantAcompte: "", dateEcheance: "",
  remise: "", note: "",
};

export default function NouvelleVente() {
  const router = useRouter();
  const [form,   setForm]   = useState(EMPTY);
  const [items,  setItems]  = useState<VenteItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [error,  setError]  = useState("");
  const submittingRef = useRef(false); // set at once, unlike `saving`: a sale must never be saved twice

  function update(patch: Partial<typeof EMPTY>) {
    setForm(f => ({ ...f, ...patch }));
    setError("");
  }

  // Not in the initial state: the page may be rendered on another day than the sale
  useEffect(() => { setForm(f => ({ ...f, dateEcheance: dateInDays(15) })); }, []);

  /* ── Products of the shop ── */
  const [stock,        setStock]        = useState<BoutiqueStockItem[]>([]);
  const [stockState,   setStockState]   = useState<"loading" | "ready" | "failed">("loading");
  const [search,       setSearch]       = useState("");
  const [showProducts, setShowProducts] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);

  async function loadStock() {
    setStockState("loading");
    try {
      const res = await fetch("/api/admin/stock-boutique?limit=500&filter=disponible");
      if (!res.ok) throw new Error();
      setStock((await res.json()).items ?? []);
      setStockState("ready");
    } catch {
      setStockState("failed");
    }
  }
  useEffect(() => { loadStock(); }, []);

  useEffect(() => {
    function closeOutside(e: MouseEvent) {
      if (!searchRef.current?.contains(e.target as Node)) setShowProducts(false);
    }
    document.addEventListener("mousedown", closeOutside);
    return () => document.removeEventListener("mousedown", closeOutside);
  }, []);

  const query    = normalize(search.trim());
  const products = query ? stock.filter(p => normalize(p.nom).includes(query) || normalize(p.reference).includes(query)) : stock;

  function addProduct(p: BoutiqueStockItem) {
    const key = itemKey(p);
    setItems(prev => {
      if (prev.some(i => i.item_key === key)) {
        return prev.map(i => i.item_key === key ? { ...i, qty: Math.min(p.quantite, i.qty + 1) } : i);
      }
      return [...prev, {
        produit_id: p.produit_id, nom: p.nom, reference: p.reference, prix_unitaire: p.prix_unitaire,
        stock_dispo: p.quantite, qty: 1, item_key: key, variant_id: p.variant_id, variant_nom: p.variant_nom,
      }];
    });
    setSearch(""); setShowProducts(false); setError("");
  }

  function setQty(key: string, qty: number) {
    if (Number.isNaN(qty)) return;
    setItems(prev => prev.map(i => i.item_key === key ? { ...i, qty: Math.max(1, Math.min(i.stock_dispo, qty)) } : i));
  }

  /* ── Client ── */
  const [suggestions,     setSuggestions]     = useState<Client[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [isNewClient,     setIsNewClient]     = useState(false);
  const [phoneMissing,    setPhoneMissing]    = useState(false); // saved client without a usable number
  const lastClientSearch = useRef(0);

  async function handleClientName(nom: string) {
    const current = ++lastClientSearch.current;
    update({ clientNom: nom, clientTel: "" });
    setPhoneMissing(false);
    setIsNewClient(nom.trim().length >= 2);
    let list: Client[] = [];
    if (nom.trim().length >= 2) {
      try {
        const res = await fetch(`/api/admin/boutique-clients?q=${encodeURIComponent(nom)}&page=1`);
        list = ((await res.json()).data ?? []).slice(0, 6);
      } catch { /* no suggestion: the name can still be typed */ }
    }
    if (current !== lastClientSearch.current) return; // typed again, or chosen, since
    setSuggestions(list);
    setShowSuggestions(list.length > 0);
  }

  function selectClient(c: Client) {
    lastClientSearch.current++;
    update({ clientNom: c.nom, clientTel: c.telephone ?? "" });
    setPhoneMissing(!hasFullPhone(c.telephone));
    setIsNewClient(false);
    setSuggestions([]);
    setShowSuggestions(false);
  }

  /* ── What the client already owes ── */
  const [dette, setDette] = useState<Dette | null>(null);
  useEffect(() => {
    setDette(null);
    if (!hasFullPhone(form.clientTel)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/admin/creances/client?tel=${encodeURIComponent(form.clientTel)}`, { signal: controller.signal })
        .then(res => (res.ok ? res.json() : null))
        .then((d: Dette | null) => { if (d && d.montant > 0) setDette(d); })
        .catch(() => { /* the alert is informative: never block the sale */ });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [form.clientTel]);

  /* ── Totals ── */
  const articles  = items.reduce((s, i) => s + i.qty, 0);
  const sousTotal = items.reduce((s, i) => s + i.prix_unitaire * i.qty, 0);
  const remise    = Math.max(0, Number(form.remise) || 0);
  const total     = Math.max(0, sousTotal - remise);
  const hasDeposit = form.statutPaiement === "acompte";
  const acompte   = hasDeposit ? Number(form.montantAcompte) || 0 : 0;
  const isCredit  = form.statutPaiement !== "paye_total";
  const reste     = Math.max(0, total - acompte);

  function findError(): string {
    if (items.length === 0) return "Ajoutez au moins un article.";
    if (remise > sousTotal) return "La remise dépasse le sous-total.";
    if (!form.clientNom.trim()) return "Le nom du client est requis.";
    if (!hasFullPhone(form.clientTel)) return "Le numéro WhatsApp du client est obligatoire (8 chiffres minimum).";
    if (hasDeposit && acompte <= 0) return "Saisissez le montant de l'acompte.";
    if (hasDeposit && acompte >= total) return "L'acompte doit être inférieur au total. Sinon, choisissez « Payé ».";
    if (isCredit && !form.dateEcheance) return "Choisissez une date d'échéance.";
    return "";
  }

  async function submit() {
    if (submittingRef.current) return;
    const problem = findError();
    setError(problem);
    if (problem) return;

    submittingRef.current = true;
    setSaving(true);
    const livraison = form.avecLivraison;
    const payload = {
      client_nom:        form.clientNom,
      client_tel:        form.clientTel,
      avec_livraison:    livraison,
      adresse_livraison: (livraison && form.adresseLivraison) || undefined,
      contact_livraison: (livraison && form.contactLivraison) || undefined,
      lien_localisation: (livraison && form.lienLocalisation) || undefined,
      mode_paiement:     form.modePaiement,
      statut_paiement:   form.statutPaiement,
      montant_acompte:   hasDeposit ? acompte : undefined,
      date_echeance:     isCredit ? form.dateEcheance : undefined,
      sous_total:        sousTotal,
      remise:            remise > 0 ? remise : undefined,
      total,
      note:              form.note || undefined,
      items: items.map(i => ({
        produit_id: i.produit_id,
        nom:        i.nom,
        reference:  i.reference,
        qty:        i.qty,
        prix:       i.prix_unitaire,
        total:      i.prix_unitaire * i.qty,
        ...(i.variant_id ? { variant_id: i.variant_id } : {}),
      })),
    };
    let failure = "";
    try {
      const res = await fetch("/api/admin/ventes/factures", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      if (!res.ok) failure = (await res.json().catch(() => ({}))).error ?? "Erreur serveur.";
    } catch {
      // The answer was lost, not necessarily the sale
      failure = "Connexion perdue. Vérifiez dans Ventes si elle est enregistrée avant de recommencer.";
    }
    if (failure) {
      submittingRef.current = false;
      setSaving(false);
      setError(failure);
      return;
    }
    try { sessionStorage.setItem(VENTE_FLASH_KEY, "Vente enregistrée ✓"); } catch { /* message only */ }
    router.push("/admin/ventes");
  }

  const errorMessage = error && (
    <p role="alert" className="flex items-center gap-2 px-3 py-2.5 bg-red-100 rounded-[10px] text-red-800 text-sm">
      <AlertTriangle className="w-4 h-4 shrink-0" /> {error}
    </p>
  );
  const saveLabel = <>{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Enregistrer la vente</>;

  return (
    <div className="max-w-6xl max-lg:pb-36">

      {/* data-page-header hides the menu row of AdminShell, as on the sales page */}
      <div data-page-header className="flex items-center gap-3">
        <Link href="/admin/ventes" aria-label="Retour aux ventes" title="Retour aux ventes"
          className="w-11 h-11 shrink-0 inline-flex items-center justify-center rounded-[10px] bg-slate-200/70 text-slate-700 hover:bg-slate-200 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
          <ChevronLeft className="w-5 h-5" />
        </Link>
        <h1 className="text-xl font-bold text-slate-900">Nouvelle vente</h1>
      </div>

      <div className="mt-3 sm:mt-5 grid gap-2.5 lg:gap-3 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_360px] items-start">

        {/* ── Products sold ── */}
        <section className={`${CARD} p-4 sm:p-5`}>
          <h2 className="max-sm:sr-only mb-3 font-bold text-slate-900">Articles</h2>
          <div ref={searchRef} className="relative" onKeyDown={e => { if (e.key === "Escape") setShowProducts(false); }}>
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 pointer-events-none" />
            <input type="text" aria-label="Ajouter un produit" autoComplete="off"
              placeholder={stockState === "loading" ? "Chargement du stock…" : "Ajouter un produit"}
              value={search} disabled={stockState !== "ready"}
              onChange={e => { setSearch(e.target.value); setShowProducts(true); }}
              onFocus={() => setShowProducts(true)} onClick={() => setShowProducts(true)}
              className={`${FIELD} h-11 pl-10 disabled:opacity-60`} />
            {stockState === "loading" && <Loader2 className="absolute right-3.5 top-3.5 w-4 h-4 animate-spin text-slate-500" />}
            {showProducts && stockState === "ready" && (
              <div className={`${MENU} p-1.5`}>
                {products.length === 0 && <p className="px-3 py-3 text-sm text-slate-600">Aucun produit en stock ne correspond.</p>}
                {products.map(p => (
                  <button key={itemKey(p)} type="button" disabled={p.quantite === 0} onClick={() => addProduct(p)}
                    className="w-full px-3 py-2.5 flex items-start justify-between gap-3 rounded-[10px] text-left text-sm hover:bg-slate-100 focus:outline-none focus-visible:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
                    <span className="min-w-0">
                      <span className="block font-semibold text-slate-900 break-words leading-snug">{p.nom}</span>
                      <span className="block mt-0.5 text-[13px] text-slate-600 break-words">{[p.variant_nom, p.reference].filter(Boolean).join(" · ")}</span>
                      {p.entrepot_nom && <Tag label={`Ext. ${p.entrepot_nom}`} color={AMBER} />}
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block font-semibold text-slate-900 tabular-nums">{formatPrice(p.prix_unitaire)}</span>
                      <span className={`block mt-0.5 text-[13px] ${p.quantite === 0 ? "text-red-700" : p.quantite <= 3 ? "text-amber-800" : "text-slate-600"}`}>
                        {p.quantite === 0 ? "Épuisé" : p.externe ? "Disponible" : `${p.quantite} en stock`}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
          {stockState === "failed" && (
            <p role="alert" className="mt-3 flex items-center justify-between gap-3 px-3 py-2 bg-red-100 rounded-[10px] text-red-800 text-sm">
              Le stock n&apos;a pas pu être chargé.
              <button type="button" onClick={loadStock} className="py-1 font-semibold underline">Réessayer</button>
            </p>
          )}

          {items.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-600">Aucun article pour l&apos;instant.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {items.map(item => (
                <li key={item.item_key} className="py-3.5 grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_auto_7.5rem_auto] items-center gap-x-3 gap-y-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 break-words leading-snug">{item.nom}</p>
                    {item.variant_nom && <p className="text-[13px] text-slate-600">{item.variant_nom}</p>}
                    <p className="mt-0.5 text-[13px] text-slate-600 tabular-nums">{formatPrice(item.prix_unitaire)}</p>
                  </div>
                  <div className="max-sm:order-3 justify-self-start flex items-center rounded-[10px] bg-slate-200/70">
                    <button type="button" aria-label={`Un de moins, ${item.nom}`} disabled={item.qty <= 1} onClick={() => setQty(item.item_key, item.qty - 1)} className={`${ICON} w-10 h-10`}><Minus className="w-3.5 h-3.5" /></button>
                    <input type="number" inputMode="numeric" aria-label={`Quantité, ${item.nom}`} min={1} max={item.stock_dispo} value={item.qty}
                      onFocus={e => e.target.select()}
                      onChange={e => setQty(item.item_key, parseInt(e.target.value, 10))}
                      className="w-10 h-10 bg-transparent text-center text-base font-semibold text-slate-900 tabular-nums rounded-[8px] focus:outline-none focus:ring-2 focus:ring-emerald-600 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" />
                    <button type="button" aria-label={`Un de plus, ${item.nom}`} disabled={item.qty >= item.stock_dispo} onClick={() => setQty(item.item_key, item.qty + 1)} className={`${ICON} w-10 h-10`}><Plus className="w-3.5 h-3.5" /></button>
                  </div>
                  <p className="max-sm:order-2 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">{formatPrice(item.prix_unitaire * item.qty)}</p>
                  <button type="button" aria-label={`Retirer ${item.nom}`} title="Retirer" onClick={() => setItems(prev => prev.filter(i => i.item_key !== item.item_key))}
                    className={`${ICON} max-sm:order-4 justify-self-end w-10 h-10 -mr-2.5`}><X className="w-4 h-4" /></button>
                </li>
              ))}
            </ul>
          )}

          <div className="pt-4 border-t border-slate-200">
            <div className="sm:ml-auto sm:max-w-[300px] space-y-2.5 text-sm">
              <p className="flex justify-between gap-3">
                <span className="text-slate-600">Sous-total</span>
                <span className="font-semibold text-slate-900 tabular-nums">{formatPrice(sousTotal)}</span>
              </p>
              <label className="flex items-center justify-between gap-3">
                <span className="text-slate-600">Remise (FCFA)</span>
                <input type="number" inputMode="numeric" min={0} max={sousTotal} placeholder="0" value={form.remise}
                  onChange={e => update({ remise: e.target.value })}
                  className={`${FIELD} !w-32 h-10 text-right font-semibold tabular-nums`} />
              </label>
            </div>
          </div>
        </section>

        <div className="grid gap-2.5 lg:gap-3 min-w-0">

          {/* ── Total, on computers (at the bottom of the screen on phones) ── */}
          <section aria-label="Total" className="max-lg:hidden rounded-[12px] p-5 bg-emerald-800 text-white text-sm">
            <p className="text-emerald-100">{isCredit ? "Total de la vente" : "Total à encaisser"}</p>
            <p className={`mt-0.5 font-bold leading-tight tabular-nums ${total >= 1e6 ? "text-2xl" : "text-[32px]"}`}>{formatPrice(total)}</p>
            <p className="mt-1 text-emerald-100">
              {articles} article{articles > 1 ? "s" : ""}{remise > 0 && `, remise ${formatPrice(remise)}`}
            </p>
            <div className="mt-4 space-y-3">
              {errorMessage}
              <button type="button" onClick={submit} disabled={saving}
                className="w-full h-11 flex items-center justify-center gap-2 rounded-[10px] bg-white text-emerald-800 font-semibold hover:bg-emerald-50 disabled:opacity-60 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-emerald-800">
                {saveLabel}
              </button>
            </div>
          </section>

          <section className={`${CARD} p-4 sm:p-5 space-y-4`}>

            {/* Client */}
            <div>
              <div className="relative" onKeyDown={e => { if (e.key === "Escape") setShowSuggestions(false); }}>
                <label htmlFor="vente-client" className={LABEL}>Client</label>
                <input id="vente-client" type="text" autoComplete="off" placeholder="Nom du client" value={form.clientNom}
                  onChange={e => handleClientName(e.target.value)}
                  onFocus={() => setShowSuggestions(suggestions.length > 0)}
                  onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
                  className={`${FIELD} h-11 font-semibold placeholder:font-normal`} />
                {showSuggestions && (
                  <div className={`${MENU} p-1.5`}>
                    {suggestions.map(c => (
                      // mousedown: the click would come after the field has lost the focus and closed the list
                      <button key={c.id} type="button" onMouseDown={() => selectClient(c)} onClick={() => selectClient(c)}
                        className="w-full px-3 py-2 rounded-[10px] text-left text-sm hover:bg-slate-100 focus:outline-none focus-visible:bg-slate-100 transition-colors">
                        <span className="block font-semibold text-slate-900 break-words leading-snug">{c.nom}</span>
                        {c.telephone && <span className="block text-[13px] text-slate-600">{c.telephone}</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {!isNewClient && !phoneMissing && form.clientTel && (
                <p className="mt-1.5 flex items-center gap-1.5 text-[13px] text-emerald-700"><UserCheck className="w-3.5 h-3.5" /> Client enregistré, {form.clientTel}</p>
              )}
              {(isNewClient || phoneMissing) && (
                <div className="mt-3">
                  <label htmlFor="vente-tel" className={LABEL}>Numéro WhatsApp</label>
                  <input id="vente-tel" type="tel" placeholder="90 00 00 00" value={form.clientTel}
                    onChange={e => update({ clientTel: e.target.value })} className={`${FIELD} h-11`} />
                  <p className="mt-1.5 text-[13px] text-slate-600">
                    {phoneMissing ? "Numéro à compléter pour ce client." : "Nouveau client, enregistré avec la vente."}
                  </p>
                </div>
              )}
              {dette && (
                <p role="status" className="mt-3 flex items-start gap-2 px-3 py-2.5 bg-red-100 rounded-[10px] text-red-800 text-sm">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    <b className="font-semibold">Ce client doit déjà {formatPrice(dette.montant)}</b>
                    {dette.factures > 1 && ` sur ${dette.factures} factures`}
                    {dette.jours_retard > 0
                      ? `, avec ${dette.jours_retard} j de retard.`
                      : dette.depuis ? `, depuis le ${dette.depuis.split("-").reverse().join("/")}.` : "."}
                  </span>
                </p>
              )}
            </div>

            {/* Payment */}
            <div role="group" aria-labelledby="vente-mode">
              <p id="vente-mode" className={LABEL}>Mode de paiement</p>
              <div className="grid grid-cols-2 gap-2">
                {MODES_PAIEMENT.map(mode => (
                  <Choice key={mode} active={form.modePaiement === mode} onClick={() => update({ modePaiement: mode })}>
                    {form.modePaiement === mode && <Check className="w-4 h-4 shrink-0" />}{MODES[mode]}
                  </Choice>
                ))}
              </div>
            </div>
            <div role="group" aria-labelledby="vente-paiement">
              <p id="vente-paiement" className={LABEL}>Paiement</p>
              <div className="grid grid-cols-3 gap-2">
                {STATUTS_PAIEMENT.map(s => (
                  <Choice key={s.value} active={form.statutPaiement === s.value} onClick={() => update({ statutPaiement: s.value })}>{s.label}</Choice>
                ))}
              </div>
            </div>

            {/* Credit sale: deposit or unpaid */}
            {isCredit && (
              <div className="space-y-4">
                {hasDeposit && (
                  <div>
                    <label htmlFor="vente-acompte" className={LABEL}>Acompte reçu (FCFA)</label>
                    <input id="vente-acompte" type="number" inputMode="numeric" min={1} max={total} placeholder="0" value={form.montantAcompte}
                      onChange={e => update({ montantAcompte: e.target.value })} className={`${FIELD} h-11 font-semibold tabular-nums`} />
                  </div>
                )}
                <div role="group" aria-labelledby="vente-echeance">
                  <p id="vente-echeance" className={LABEL}>Échéance du solde</p>
                  <EcheancePicker value={form.dateEcheance} onChange={date => update({ dateEcheance: date })} />
                </div>
                <dl className="px-3 py-2.5 space-y-1.5 rounded-[10px] bg-amber-100 text-amber-800 text-sm tabular-nums [&>div]:flex [&>div]:justify-between [&>div]:gap-3 [&_dd]:font-semibold">
                  <div><dt>Reste à payer</dt><dd>{formatPrice(reste)}</dd></div>
                  {dette && <div><dt>Dette après cette vente</dt><dd>{formatPrice(dette.montant + reste)}</dd></div>}
                </dl>
              </div>
            )}

            {/* Delivery */}
            <div>
              <button type="button" role="switch" aria-checked={form.avecLivraison}
                // A delivered sale is usually paid on delivery
                onClick={() => update(form.avecLivraison ? { avecLivraison: false } : { avecLivraison: true, statutPaiement: "non_paye" })}
                className="w-full min-h-11 flex items-center gap-2.5 text-left text-sm font-semibold text-slate-700 rounded-[10px] focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
                <Truck className="w-4 h-4 shrink-0" /> <span className="flex-1">Livraison à domicile</span>
                <span className={`w-11 h-6 p-0.5 shrink-0 rounded-full transition-colors ${form.avecLivraison ? "bg-emerald-700" : "bg-slate-400"}`}>
                  <span className={`block w-5 h-5 rounded-full bg-white transition-transform ${form.avecLivraison ? "translate-x-5" : ""}`} />
                </span>
              </button>
              {form.avecLivraison && (
                <div className="mt-2 space-y-3">
                  <div>
                    <label htmlFor="vente-adresse" className={LABEL}>Adresse</label>
                    <input id="vente-adresse" type="text" placeholder="Lomé, Tokoin, rue 123" value={form.adresseLivraison}
                      onChange={e => update({ adresseLivraison: e.target.value })} className={`${FIELD} h-11`} />
                  </div>
                  <div>
                    <label htmlFor="vente-contact" className={LABEL}>Contact à livrer</label>
                    <input id="vente-contact" type="tel" placeholder="90 00 00 00" value={form.contactLivraison}
                      onChange={e => update({ contactLivraison: e.target.value })} className={`${FIELD} h-11`} />
                  </div>
                  <div>
                    <label htmlFor="vente-lieu" className={LABEL}>Lien de localisation</label>
                    <input id="vente-lieu" type="url" placeholder="https://maps.app.goo.gl/…" value={form.lienLocalisation}
                      onChange={e => update({ lienLocalisation: e.target.value })} className={`${FIELD} h-11`} />
                    <MapPreview url={form.lienLocalisation} />
                  </div>
                </div>
              )}
            </div>

            {/* Note */}
            <div>
              <label htmlFor="vente-note" className={LABEL}>Note</label>
              <textarea id="vente-note" rows={1} placeholder="Facultatif" value={form.note}
                onChange={e => update({ note: e.target.value })} className={`${FIELD} min-h-11 py-2.5 block`} />
            </div>
          </section>
        </div>
      </div>

      {/* ── Total, always at hand on phones ── */}
      <div className="lg:hidden fixed inset-x-0 bottom-0 z-20 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-2.5 bg-white shadow-[0_-4px_16px_rgba(15,23,42,0.08)]">
        {errorMessage}
        <p className="flex items-center justify-between text-sm text-slate-600">
          Total <span className="text-xl font-bold text-slate-900 tabular-nums">{formatPrice(total)}</span>
        </p>
        <button type="button" onClick={submit} disabled={saving}
          className="w-full h-12 flex items-center justify-center gap-2 rounded-[10px] bg-emerald-800 text-white text-sm font-semibold hover:bg-emerald-900 disabled:opacity-60 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2">
          {saveLabel}
        </button>
      </div>
    </div>
  );
}
