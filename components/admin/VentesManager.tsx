"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  TrendingUp, TrendingDown, Truck, Plus, Search,
  Eye, Trash2, Printer, Loader2, ChevronLeft, ChevronRight,
  X, Check, AlertTriangle, Pencil, PackageCheck,
  CreditCard, Banknote, Smartphone, Building2, Package,
  ShoppingCart, Minus, MapPin, UserCheck,
  Warehouse, DollarSign,
} from "lucide-react";
import PageHeader from "@/components/admin/PageHeader";
import type { Facture, Livraison, BoutiqueStockItem } from "@/lib/admin-db";
import type { AnnulationPreview } from "@/lib/ventes";
import { formatPrice } from "@/lib/utils";
import BoutiqueDocPrint from "@/components/admin/BoutiqueDocPrint";
import { useAdminSSE } from "@/components/admin/useAdminSSE";
import VentesFilterBar, { fromAddress, hasFilters, toParams } from "@/components/admin/VentesFilterBar";
import type { VentesFilters } from "@/components/admin/VentesFilterBar";
import EcheancePicker, { dateInDays } from "@/components/admin/EcheancePicker";

/* ─── Types ─── */

interface Stats {
  factures: number; livraisons: number; ca_total: number; factures_payees: number;
  ventes_jour_montant: number; ventes_jour_count: number;
  commandes_livrees_jour_count: number;
  depenses_jour: number; rentrees_jour: number;
  solde_jour: number;
  total_recettes: number; total_depenses: number; solde_net: number;
  stock_produits: number; stock_epuises: number;
}

interface Props {
  initialFactures:   Facture[];
  initialLivraisons: Livraison[];
  initialStats:      Stats;
  totalFactures:     number;
  totalLivraisons:   number;
  canCreate?:        boolean;
  canEdit?:          boolean;
  canDelete?:        boolean;
}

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

interface NewVenteModal {
  clientNom:        string;
  clientTel:        string;
  avecLivraison:    boolean;
  adresseLivraison: string;
  contactLivraison: string;
  lienLocalisation: string;
  modePaiement:     string;
  statutPaiement:   string;
  montantAcompte:   string;
  dateEcheance:     string;
  remiseGlobale:    string;
  note:             string;
  saving:           boolean;
  error:            string;
}

/* ─── Constants ─── */
const MODES_PAIEMENT = [
  { value: "especes",           label: "Espèces",          icon: Banknote },
  { value: "mix_by_yas",        label: "Mix by Yas",       icon: CreditCard },
  { value: "moov_money",        label: "Moov Money",       icon: Smartphone },
  { value: "virement_bancaire", label: "Virement bancaire",icon: Building2 },
];

/** Sale confirmations and reminders need a full 8-digit number. */
const hasFullPhone = (tel: string | null) => (tel ?? "").replace(/\D/g, "").length >= 8;

const STATUTS_PAIEMENT = [
  { value: "paye_total", label: "Payé en totalité", color: "border-emerald-400 bg-emerald-50 text-emerald-700" },
  { value: "acompte",    label: "Acompte",          color: "border-amber-400 bg-amber-50 text-amber-700" },
  { value: "non_paye",   label: "Non payé",         color: "border-red-400 bg-red-50 text-red-700" },
];

const FACTURE_STATUTS: { value: Facture["statut"]; label: string; color: string }[] = [
  { value: "brouillon", label: "Brouillon", color: "bg-slate-100 text-slate-600" },
  { value: "valide",    label: "Validé",    color: "bg-blue-100 text-blue-700" },
];

const isPaid = (f: Facture) => f.statut === "paye" || f.statut_paiement === "paye_total" || f.statut_paiement === "paye";


const LIVRAISON_STATUTS: { value: Livraison["statut"]; label: string; color: string }[] = [
  { value: "en_attente", label: "En attente", color: "bg-slate-100 text-slate-600" },
  { value: "en_cours",   label: "En cours",   color: "bg-blue-100 text-blue-700" },
  { value: "livre",      label: "Livré",      color: "bg-emerald-100 text-emerald-700" },
  { value: "echoue",     label: "Échoué",     color: "bg-red-100 text-red-700" },
];

/* ─── Map preview ─── */
function MapPreview({ url }: { url: string }) {
  if (!url.trim()) return null;
  const match = url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (match) {
    const lat = parseFloat(match[1]);
    const lng = parseFloat(match[2]);
    const d   = 0.005;
    const src = `https://www.openstreetmap.org/export/embed.html?bbox=${lng-d},${lat-d},${lng+d},${lat+d}&layer=mapnik&marker=${lat},${lng}`;
    return (
      <div className="mt-2 rounded-xl overflow-hidden border border-indigo-200">
        <iframe src={src} className="w-full h-44" style={{ border: 0 }} loading="lazy" title="Localisation" />
      </div>
    );
  }
  if (url.startsWith("http")) {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer"
        className="mt-2 flex items-center gap-2 px-3 py-2 bg-white border border-indigo-200 rounded-xl text-indigo-600 text-sm font-semibold hover:bg-indigo-50 transition-colors">
        <MapPin className="w-4 h-4 shrink-0" />
        Voir la localisation sur la carte
      </a>
    );
  }
  return null;
}

/* ─── Helpers ─── */
function statutBadge(statut: string, list: { value: string; label: string; color: string }[]) {
  const s = list.find(x => x.value === statut);
  return (
    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${s?.color ?? "bg-slate-100 text-slate-600"}`}>
      {s?.label ?? statut}
    </span>
  );
}

function formatDate(d: string) {
  const dt = new Date(d);
  return (
    dt.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" }) +
    " " +
    dt.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
  );
}

function getStatutDisplay(f: Facture): { label: string; color: string } {
  if (f.statut === "annule")   return { label: "Annulé",    color: "bg-red-100 text-red-700" };
  if (f.statut === "brouillon") return { label: "Brouillon", color: "bg-slate-100 text-slate-600" };
  return { label: "Validé", color: "bg-green-50 text-green-700 border border-green-200" };
}

const LIMIT = 50;

const emptyModal = (): NewVenteModal => ({
  clientNom:        "",
  clientTel:        "",
  avecLivraison:    false,
  adresseLivraison: "",
  contactLivraison: "",
  lienLocalisation: "",
  modePaiement:     "especes",
  statutPaiement:   "paye_total",
  montantAcompte:   "",
  dateEcheance:     dateInDays(15),
  remiseGlobale:    "",
  note:             "",
  saving:           false,
  error:            "",
});

/* ══════════════════════════════════════════════════════════════════
   COMPONENT
══════════════════════════════════════════════════════════════════ */
export default function VentesManager({
  initialFactures, initialLivraisons,
  initialStats, totalFactures, totalLivraisons,
  canCreate = true, canEdit = true, canDelete = true,
}: Props) {

  /* ── State principal ── */
  const [stats,      setStats]      = useState<Stats>(initialStats);
  const [factures,   setFactures]   = useState<Facture[]>(initialFactures);
  const [livraisons, setLivraisons] = useState<Livraison[]>(initialLivraisons);
  const [totals,     setTotals]     = useState({ factures: totalFactures, livraisons: totalLivraisons });
  const [offset,     setOffset]     = useState(0);
  // Kept in the page address, so that a reload or "back" finds them again (client-only component)
  const [filters,    setFilters]    = useState<VentesFilters>(fromAddress);
  const [montant,    setMontant]    = useState<number | null>(null); // total of the filtered sales
  const [listError,  setListError]  = useState("");
  const lastFetch = useRef(0);
  const [loading,    setLoading]    = useState(false);
  const [flash,      setFlash]      = useState("");

  /* ── Modal état ── */
  const [modal,      setModal]      = useState<NewVenteModal | null>(null);

  /* ── Modal Modifier ── */
  type EditState = { facture: Facture; statut: string; mode_paiement: string; saving: boolean; error: string };
  const [editState,    setEditState]    = useState<EditState | null>(null);
  /* ── Annulation : preview is null while loading ── */
  type CancelState = { facture: Facture; preview: AnnulationPreview | null; saving: boolean; error: string };
  const [cancelState, setCancelState] = useState<CancelState | null>(null);
  const [printFacture, setPrintFacture] = useState<Facture | null>(null);

  const router = useRouter();

  /* ── Client autocomplete ── */
  const [clientSuggestions, setClientSuggestions] = useState<{id:number;nom:string;telephone:string|null}[]>([]);
  const [showSuggestions,   setShowSuggestions]   = useState(false);
  const [isNewClient,       setIsNewClient]       = useState(false);
  const [phoneMissing,      setPhoneMissing]      = useState(false); // saved client without a usable number
  const clientRef = useRef<HTMLDivElement>(null);

  /* ── Dette du client choisi ── */
  type Dette = { montant: number; factures: number; jours_retard: number; depuis: string | null };
  const [dette, setDette] = useState<Dette | null>(null);
  const clientTel = modal?.clientTel ?? "";
  useEffect(() => {
    setDette(null);
    if (!hasFullPhone(clientTel)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/admin/creances/client?tel=${encodeURIComponent(clientTel)}`, { signal: controller.signal })
        .then(res => (res.ok ? res.json() : null))
        .then((d: Dette | null) => { if (d && d.montant > 0) setDette(d); })
        .catch(() => { /* the alert is informative: never block the sale */ });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [clientTel]);

  /* ── Panier (articles de la vente) ── */
  const [items,          setItems]          = useState<VenteItem[]>([]);
  const [boutiqueStock,  setBoutiqueStock]  = useState<BoutiqueStockItem[]>([]);
  const [loadingStock,   setLoadingStock]   = useState(false);
  const [prodSearch,     setProdSearch]     = useState("");
  const [showDropdown,   setShowDropdown]   = useState(false);
  const searchRef    = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);

  /* ── Totaux calculés ── */
  const sousTotal   = items.reduce((s, i) => s + i.prix_unitaire * i.qty, 0);
  const remise      = modal ? (Number(modal.remiseGlobale) || 0) : 0;
  const totalVente  = Math.max(0, sousTotal - remise);
  const acompte     = modal ? Number(modal.montantAcompte) || 0 : 0;
  const resteAPayer = Math.max(0, totalVente - acompte);
  const isCredit    = modal !== null && modal.statutPaiement !== "paye_total";
  const resteCredit = modal?.statutPaiement === "acompte" ? resteAPayer : totalVente;

  function showFlash(msg: string) { setFlash(msg); setTimeout(() => setFlash(""), 3500); }

  /* ── Fermer dropdown si clic extérieur ── */
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  /* ── Charger le stock boutique quand le modal s'ouvre ── */
  async function openModal() {
    setItems([]);
    setProdSearch("");
    setShowDropdown(false);
    setModal(emptyModal());
    setLoadingStock(true);
    try {
      const res  = await fetch("/api/admin/stock-boutique?limit=500&filter=disponible");
      const data = await res.json();
      if (res.ok) setBoutiqueStock(data.items ?? []);
    } finally {
      setLoadingStock(false);
    }
  }

  function closeModal() {
    setModal(null);
    setItems([]);
    setBoutiqueStock([]);
    setProdSearch("");
    setClientSuggestions([]);
    setShowSuggestions(false);
    setIsNewClient(false);
    setPhoneMissing(false);
  }

  /* ── Client autocomplete handlers ── */
  async function handleClientNomChange(val: string) {
    setModal(m => m ? { ...m, clientNom: val, clientTel: "" } : m);
    setIsNewClient(false);
    setPhoneMissing(false);
    if (val.trim().length < 2) {
      setClientSuggestions([]);
      setShowSuggestions(false);
      return;
    }
    try {
      const res  = await fetch(`/api/admin/boutique-clients?q=${encodeURIComponent(val)}&page=1`);
      const data = await res.json();
      const list = (data.data ?? []).slice(0, 6) as {id:number;nom:string;telephone:string|null}[];
      setClientSuggestions(list);
      setShowSuggestions(list.length > 0);
    } catch { setClientSuggestions([]); }
    setIsNewClient(true);
  }

  function selectClient(c: {id:number;nom:string;telephone:string|null}) {
    setModal(m => m ? { ...m, clientNom: c.nom, clientTel: c.telephone ?? "" } : m);
    setPhoneMissing(!hasFullPhone(c.telephone));
    setClientSuggestions([]);
    setShowSuggestions(false);
    setIsNewClient(false);
  }

  /* ── Produits filtrés pour le dropdown ── */
  const filteredProducts = boutiqueStock.filter(p => {
    if (!prodSearch.trim()) return true;
    const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
    const q = normalize(prodSearch);
    return normalize(p.nom).includes(q) || normalize(p.reference).includes(q);
  });

  /* ── Ajouter un produit au panier ── */
  function addProduct(p: BoutiqueStockItem) {
    setItems(prev => {
      const key = `${p.produit_id}_v${p.variant_id ?? 0}`;
      const existing = prev.find(i => i.item_key === key);
      if (existing) {
        // Increase qty if within stock
        if (existing.qty < p.quantite) {
          return prev.map(i => i.item_key === key ? { ...i, qty: i.qty + 1 } : i);
        }
        return prev; // already at max
      }
      if (p.quantite === 0) return prev; // no stock
      return [...prev, {
        produit_id:    p.produit_id,
        nom:           p.nom,
        reference:     p.reference,
        prix_unitaire: p.prix_unitaire,
        stock_dispo:   p.quantite,
        qty:           1,
        item_key:      key,
        variant_id:    p.variant_id,
        variant_nom:   p.variant_nom,
      }];
    });
    setProdSearch("");
    setShowDropdown(false);
  }

  function removeItem(item_key: string) {
    setItems(prev => prev.filter(i => i.item_key !== item_key));
  }

  function changeQty(item_key: string, delta: number) {
    setItems(prev => prev.map(i => {
      if (i.item_key !== item_key) return i;
      const newQty = Math.max(1, Math.min(i.stock_dispo, i.qty + delta));
      return { ...i, qty: newQty };
    }));
  }

  function setQtyDirect(item_key: string, val: string) {
    const n = parseInt(val, 10);
    if (isNaN(n)) return;
    setItems(prev => prev.map(i => {
      if (i.item_key !== item_key) return i;
      return { ...i, qty: Math.max(1, Math.min(i.stock_dispo, n)) };
    }));
  }

  /* ── Fetch tableau ── */
  const fetchTab = useCallback(async (f: VentesFilters, off: number) => {
    const current = ++lastFetch.current;
    setLoading(true);
    const params = toParams(f);
    if (off) params.set("offset", String(off));
    params.set("limit", String(LIMIT));
    let error = "";
    try {
      const res  = await fetch(`/api/admin/ventes/factures?${params}`);
      const data = await res.json();
      if (current !== lastFetch.current) return; // a newer search is running
      if (res.ok) {
        setFactures(data.items); setStats(data.stats); setMontant(data.montant);
        setTotals(p => ({ ...p, factures: data.total }));
      } else {
        error = data.error ?? "Erreur serveur.";
      }
    } catch {
      error = "Erreur réseau, réessayez.";
    }
    if (current !== lastFetch.current) return;
    setListError(error);
    setLoading(false);
  }, []);

  // The page is rendered without filters: apply those of the address
  useEffect(() => {
    const initial = fromAddress();
    if (hasFilters(initial)) fetchTab(initial, 0);
  }, [fetchTab]);

  const { subscribe } = useAdminSSE();
  useEffect(() => {
    return subscribe((e) => {
      if (e.type === "vente") fetchTab(filters, offset);
    });
  }, [subscribe, fetchTab, filters, offset]);

  function applyFilters(f: VentesFilters) {
    setFilters(f); setOffset(0); fetchTab(f, 0);
    const query = toParams(f).toString();
    window.history.replaceState(null, "", window.location.pathname + (query ? `?${query}` : ""));
  }
  function paginate(off: number)  { setOffset(off); fetchTab(filters, off); }

  /* ── Delete ── */
  async function handleDelete(f: Facture) {
    if (!confirm(
      `Supprimer définitivement la vente ${f.reference} ?\n\n` +
      "Elle disparaît de l'historique, de la caisse et du stock, y compris pour les jours passés. " +
      "Pour garder une trace, utilisez plutôt Modifier > Annuler la vente."
    )) return;
    try {
      const res = await fetch(`/api/admin/ventes/factures/${f.id}`, { method: "DELETE" });
      if (res.ok) { showFlash("Supprimé ✓"); fetchTab(filters, offset); return; }
      const data = await res.json().catch(() => ({}));
      alert(data.error ?? "La vente n'a pas été supprimée.");
    } catch {
      alert("Erreur réseau : la vente n'a pas été supprimée.");
    }
  }

  /* ── Annuler une vente ── */
  async function openCancel(facture: Facture) {
    setEditState(null);
    setCancelState({ facture, preview: null, saving: false, error: "" });
    let preview: AnnulationPreview | null = null;
    let error = "";
    try {
      const res  = await fetch(`/api/admin/ventes/factures/${facture.id}/annulation`);
      const data = await res.json().catch(() => ({}));
      if (res.ok) preview = data; else error = data.error ?? "Erreur serveur.";
    } catch {
      error = "Erreur réseau, réessayez.";
    }
    setCancelState(s => s?.facture.id === facture.id ? { ...s, preview, error } : s);
  }

  async function submitCancel() {
    if (!cancelState?.preview || cancelState.saving) return;
    setCancelState(s => s ? { ...s, saving: true, error: "" } : s);
    let error = "";
    try {
      const res = await fetch(`/api/admin/ventes/factures/${cancelState.facture.id}`, {
        method:  "PATCH",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({ statut: "annule" }),
      });
      if (!res.ok) error = (await res.json().catch(() => ({}))).error ?? "Erreur serveur.";
    } catch {
      error = "Erreur réseau, réessayez.";
    }
    if (error) { setCancelState(s => s ? { ...s, saving: false, error } : s); return; }
    setCancelState(null);
    showFlash("Vente annulée ✓");
    fetchTab(filters, offset);
  }

  /* ── Créer la vente ── */
  async function submitVente() {
    if (!modal) return;
    if (submittingRef.current) return;
    if (!modal.clientNom.trim()) {
      setModal(m => m ? { ...m, error: "Le nom du client est requis." } : m);
      return;
    }
    if (items.length === 0) {
      setModal(m => m ? { ...m, error: "Ajoutez au moins un article." } : m);
      return;
    }
    if (modal.statutPaiement === "acompte" && (!modal.montantAcompte || Number(modal.montantAcompte) <= 0)) {
      setModal(m => m ? { ...m, error: "Saisissez le montant de l'acompte." } : m);
      return;
    }
    if (modal.statutPaiement === "acompte" && acompte >= totalVente) {
      setModal(m => m ? { ...m, error: "L'acompte doit être inférieur au total. Sinon, choisissez « Payé en totalité »." } : m);
      return;
    }
    if (!hasFullPhone(modal.clientTel)) {
      setModal(m => m ? { ...m, error: "Le numéro WhatsApp du client est obligatoire (8 chiffres minimum)." } : m);
      return;
    }
    if (isCredit && !modal.dateEcheance) {
      setModal(m => m ? { ...m, error: "Choisissez une date d'échéance." } : m);
      return;
    }

    submittingRef.current = true;
    setModal(m => m ? { ...m, saving: true, error: "" } : m);

    const payload = {
      client_nom:        modal.clientNom,
      client_tel:        modal.clientTel || undefined,
      avec_livraison:    modal.avecLivraison,
      adresse_livraison: modal.avecLivraison ? modal.adresseLivraison || undefined : undefined,
      contact_livraison: modal.avecLivraison ? modal.contactLivraison || undefined : undefined,
      lien_localisation: modal.avecLivraison ? modal.lienLocalisation || undefined : undefined,
      mode_paiement:     modal.modePaiement,
      statut_paiement:   modal.statutPaiement,
      montant_acompte:   modal.statutPaiement === "acompte" ? Number(modal.montantAcompte) : undefined,
      date_echeance:     isCredit ? modal.dateEcheance : undefined,
      sous_total:        sousTotal,
      remise:            remise > 0 ? remise : undefined,
      total:             totalVente,
      note:              modal.note || undefined,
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

    const res  = await fetch("/api/admin/ventes/factures", {
      method:  "POST",
      headers: { "Content-Type": "application/json" },
      body:    JSON.stringify(payload),
    });
    const data = await res.json();

    if (res.ok) {
      submittingRef.current = false;
      closeModal();
      showFlash("Vente enregistrée ✓");
      fetchTab(filters, offset);
    } else {
      submittingRef.current = false;
      setModal(m => m ? { ...m, saving: false, error: data.error ?? "Erreur" } : m);
    }
  }

  function handlePrint(f: Facture) { setPrintFacture(f); }

  /* ── Valider livraison (site_order) ── */
  async function handleMarkDelivered(orderId: number) {
    if (!confirm("Marquer cette commande comme livrée ?")) return;
    const res = await fetch(`/api/admin/orders/${orderId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "delivered" }),
      credentials: "include",
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(data.error ?? "Livraison non validée. Réessayez.");
    }
    fetchTab(filters, offset);
  }

  /* ── Voir détail ── */
  function handleView(f: Facture) { router.push(`/admin/ventes/${f.id}`); }

  /* ── Modifier ── */
  function handleEdit(f: Facture) {
    setEditState({
      facture:         f,
      statut:          f.statut,
      mode_paiement:   f.mode_paiement   ?? "especes",
      saving:          false,
      error:           "",
    });
  }

  async function submitEdit() {
    if (!editState) return;
    setEditState(s => s ? { ...s, saving: true, error: "" } : s);
    const res = await fetch(`/api/admin/ventes/factures/${editState.facture.id}`, {
      method:  "PATCH",
      headers: { "Content-Type": "application/json" },
      body:    JSON.stringify({
        ...(editState.statut !== editState.facture.statut ? { statut: editState.statut } : {}),
        mode_paiement: editState.mode_paiement,
      }),
    });
    if (res.ok) {
      setFactures(prev => prev.map(f => f.id === editState.facture.id
        ? { ...f, statut: editState.statut as Facture["statut"], mode_paiement: editState.mode_paiement }
        : f
      ));
      setEditState(null);
      showFlash("Vente mise à jour ✓");
    } else {
      const data = await res.json();
      setEditState(s => s ? { ...s, saving: false, error: data.error ?? "Erreur" } : s);
    }
  }

  /* ── Pagination ── */
  const currentTotal = totals.factures;
  const totalPages   = Math.ceil(currentTotal / LIMIT);
  const currentPage  = Math.floor(offset / LIMIT) + 1;
  const rows = factures;

  /* ════════════════════════════════════
     RENDER
  ════════════════════════════════════ */
  // Rendered in the right column on desktop, in the fixed footer on mobile
  const saleActions = modal && (
    <>
      {modal.error && (
        <div role="alert" className="flex items-center gap-2 px-3 py-2.5 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm">
          <AlertTriangle className="w-4 h-4 shrink-0" /> {modal.error}
        </div>
      )}
      <div className="flex gap-2">
        <button onClick={submitVente}
          disabled={modal.saving || !modal.clientNom.trim() || items.length === 0}
          className="flex-1 flex items-center justify-center gap-2 py-3 rounded-2xl bg-amber-500 text-white font-bold text-sm hover:bg-amber-600 disabled:opacity-50 transition-all">
          {modal.saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
          Enregistrer
        </button>
        <button onClick={closeModal}
          className="px-4 py-3 rounded-2xl border border-slate-200 text-slate-600 text-sm font-semibold hover:bg-slate-50 transition-colors">
          Annuler
        </button>
      </div>
    </>
  );

  return (
    <div className="space-y-5">

      {/* Flash */}
      {flash && (
        <div className="fixed top-4 right-4 z-50 bg-emerald-600 text-white px-5 py-3 rounded-2xl shadow-lg text-sm font-semibold">
          {flash}
        </div>
      )}

      <PageHeader
        title="Ventes"
        subtitle="Gérez vos ventes et livraisons"
        accent="amber"
        searchValue={filters.q}
        onSearchChange={q => applyFilters({ ...filters, q })}
        onSearch={e => { e.preventDefault(); applyFilters(filters); }}
        searchPlaceholder="Nom, référence, téléphone"
        onRefresh={() => fetchTab(filters, offset)}
        refreshLoading={loading}
        ctaLabel="Nouvelle vente"
        onCtaClick={canCreate ? openModal : undefined}
      />

      {/* KPI Dashboard */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Produits en stock */}
        <div className="bg-white rounded-2xl border border-slate-100 p-5 shadow-sm">
          <div className="flex items-start justify-between mb-1">
            <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Produits en stock</p>
            <Warehouse className="w-8 h-8 text-slate-400 opacity-30" />
          </div>
          <p className="text-2xl font-bold text-slate-900 tabular-nums">{new Intl.NumberFormat("fr-FR").format(stats.stock_produits)}</p>
          {stats.stock_epuises > 0 && (
            <span className="mt-3 inline-flex px-2.5 py-1 rounded-full text-xs font-semibold bg-red-50 text-red-600 border border-red-100">
              {stats.stock_epuises} produit{stats.stock_epuises > 1 ? "s" : ""} épuisé{stats.stock_epuises > 1 ? "s" : ""}
            </span>
          )}
        </div>

        {/* Solde du jour */}
        <div className="bg-white rounded-2xl border border-slate-100 p-5 shadow-sm">
          <div className="flex items-start justify-between mb-1">
            <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Solde aujourd&apos;hui</p>
            <Banknote className="w-8 h-8 text-emerald-400 opacity-40" />
          </div>
          {(() => {
            const solde = stats.ventes_jour_montant + stats.rentrees_jour - stats.depenses_jour;
            return (
              <p className={`text-2xl font-bold tabular-nums ${solde >= 0 ? "text-slate-900" : "text-red-600"}`}>
                {new Intl.NumberFormat("fr-FR").format(solde)}{" "}
                <span className="text-sm font-semibold text-emerald-500">FCFA</span>
              </p>
            );
          })()}
        </div>

        {/* Ventes aujourd'hui */}
        <div className="bg-white rounded-2xl border border-slate-100 p-5 shadow-sm">
          <div className="flex items-start justify-between mb-1">
            <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Ventes aujourd&apos;hui</p>
            <ShoppingCart className="w-8 h-8 text-slate-400 opacity-30" />
          </div>
          <p className="text-2xl font-bold text-slate-900 tabular-nums">
            {new Intl.NumberFormat("fr-FR").format(stats.ventes_jour_montant)}{" "}
            <span className="text-sm font-semibold text-emerald-500">FCFA</span>
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <span className="inline-flex px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-100">
              {stats.ventes_jour_count} vente{stats.ventes_jour_count !== 1 ? "s" : ""}
            </span>
            {(stats.commandes_livrees_jour_count ?? 0) > 0 && (
              <span className="inline-flex px-2.5 py-1 rounded-full text-xs font-semibold bg-violet-50 text-violet-700 border border-violet-100">
                {stats.commandes_livrees_jour_count} commande{stats.commandes_livrees_jour_count !== 1 ? "s" : ""}
              </span>
            )}
          </div>
        </div>

        {/* Rentrées */}
        <div className="bg-white rounded-2xl border border-slate-100 p-5 shadow-sm">
          <div className="flex items-start justify-between mb-1">
            <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Rentrées</p>
            <DollarSign className="w-8 h-8 text-cyan-400 opacity-40" />
          </div>
          <p className="text-2xl font-bold text-slate-900 tabular-nums">
            {new Intl.NumberFormat("fr-FR").format(stats.rentrees_jour)}{" "}
            <span className="text-sm font-semibold text-cyan-500">FCFA</span>
          </p>
        </div>
      </div>

      {/* Dépenses */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-100 p-5 shadow-sm">
          <div className="flex items-start justify-between mb-1">
            <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Dépenses</p>
            <TrendingDown className="w-8 h-8 text-red-400 opacity-40" />
          </div>
          <p className="text-2xl font-bold tabular-nums text-red-600">
            {new Intl.NumberFormat("fr-FR").format(stats.depenses_jour)}{" "}
            <span className="text-sm font-semibold text-red-400">FCFA</span>
          </p>
        </div>
      </div>


      <VentesFilterBar filters={filters} onChange={applyFilters} total={totals.factures} montant={montant} />

      {listError && (
        <p role="alert" className="flex items-center gap-2 px-4 py-3 bg-red-50 border border-red-200 rounded-2xl text-red-700 text-sm">
          <AlertTriangle className="w-4 h-4 shrink-0" /> {listError}
        </p>
      )}

      {/* ── Table ── */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200">
        {loading ? (
          <div className="py-20 flex flex-col items-center gap-3 text-slate-400">
            <Loader2 className="w-8 h-8 animate-spin" />
            <p className="text-sm font-semibold">Chargement…</p>
          </div>
        ) : rows.length === 0 ? (
          <div className="py-20 flex flex-col items-center gap-3 text-slate-400">
            <Package className="w-10 h-10 opacity-30" />
            <p className="font-semibold">Aucun élément trouvé</p>
          </div>
        ) : (
          <>
            {/* ── Mobile cards (md:hidden) ── */}
            <div className="md:hidden divide-y divide-slate-100">
              {(rows as Facture[]).map(f => {
                const s = getStatutDisplay(f);
                const totalFacture = f.source === "site_order"
                  ? Math.max(0, (f.sous_total ?? f.total) - (f.coupon_remise ?? 0))
                  : f.total;
                const reste = (f.statut_paiement === "paye_total" || f.statut_paiement === "paye")
                  ? 0
                  : f.statut_paiement === "acompte" && f.montant_acompte != null
                    ? totalFacture - f.montant_acompte
                    : totalFacture;
                return (
                  <div
                    key={f.id}
                    className="px-4 py-3.5 bg-white active:bg-slate-50 cursor-pointer"
                    onClick={() => handleView(f)}
                  >
                    {/* Row 1 : reference + commande/livraison badge + status */}
                    <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                      <span className="font-mono text-xs font-bold text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-md">
                        {f.reference}
                      </span>
                      {f.source === "site_order" ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-violet-50 text-violet-600 text-[10px] font-bold rounded-full border border-violet-100">
                          <Truck className="w-3 h-3" /> Commande
                        </span>
                      ) : f.avec_livraison === 1 ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-indigo-50 text-indigo-600 text-[10px] font-bold rounded-full border border-indigo-100">
                          <Truck className="w-3 h-3" /> Livraison
                        </span>
                      ) : null}
                      <span className={`ml-auto inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${s.color}`}>
                        {s.label}
                      </span>
                    </div>

                    {/* Row 2 : client name */}
                    <div className="font-semibold text-slate-900 text-sm mb-0.5">{f.client_nom}</div>

                    {/* Row 3 : phone · date+time · vendeur */}
                    <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-xs text-slate-500 mb-2">
                      {f.client_tel && <span>{f.client_tel}</span>}
                      {f.client_tel && <span>·</span>}
                      <span>{formatDate(f.created_at)}</span>
                      {f.vendeur && <><span>·</span><span className="text-slate-400">par <span className="font-semibold text-slate-500">{f.vendeur}</span></span></>}
                    </div>

                    {/* Row 4 : montant + actions */}
                    <div className="flex items-center justify-between" onClick={e => e.stopPropagation()}>
                      <span className={`text-sm font-bold ${reste > 0 ? "text-red-600" : "text-emerald-600"}`}>
                        {reste > 0 ? `Reste : ${formatPrice(reste)}` : `Total : ${formatPrice(totalFacture)}`}
                      </span>
                      <div className="flex items-center gap-0.5">
                        <button onClick={() => handleView(f)} title="Voir" className="p-2 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-indigo-600 transition-colors"><Eye className="w-4 h-4" /></button>
                        {canEdit && f.statut !== "annule" && <button onClick={() => handleEdit(f)} title="Modifier" className="p-2 rounded-xl hover:bg-amber-50 text-slate-400 hover:text-amber-600 transition-colors"><Pencil className="w-4 h-4" /></button>}
                        {f.source === "site_order" && f.order_id && f.order_status !== "delivered" && f.order_status !== "cancelled" && (
                          <button onClick={() => handleMarkDelivered(f.order_id!)} title="Valider livraison" className="p-2 rounded-xl hover:bg-green-50 text-slate-400 hover:text-green-600 transition-colors"><PackageCheck className="w-4 h-4" /></button>
                        )}
                        <button onClick={() => handlePrint(f)} title="Imprimer" className="p-2 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition-colors"><Printer className="w-4 h-4" /></button>
                        {canDelete && f.source !== "site_order" && (
                          <button onClick={() => handleDelete(f)} title="Supprimer" className="p-2 rounded-xl hover:bg-red-50 text-slate-400 hover:text-red-600 transition-colors"><Trash2 className="w-4 h-4" /></button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* ── Desktop table (hidden on mobile) ── */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-100">
                  <tr>
                    <th className="text-left px-5 py-3.5 font-semibold text-slate-600 text-xs uppercase tracking-wider">Date</th>
                    <th className="text-left px-5 py-3.5 font-semibold text-slate-600 text-xs uppercase tracking-wider">Référence</th>
                    <th className="text-left px-5 py-3.5 font-semibold text-slate-600 text-xs uppercase tracking-wider">Client</th>
                    <th className="text-right px-5 py-3.5 font-semibold text-slate-600 text-xs uppercase tracking-wider hidden lg:table-cell">Montant</th>
                    <th className="text-center px-5 py-3.5 font-semibold text-slate-600 text-xs uppercase tracking-wider">Statut</th>
                    <th className="text-center px-5 py-3.5 font-semibold text-slate-600 text-xs uppercase tracking-wider">Paiement</th>
                    <th className="text-left px-5 py-3.5 font-semibold text-slate-600 text-xs uppercase tracking-wider hidden lg:table-cell">Vendeur</th>
                    <th className="px-5 py-3.5 text-center font-semibold text-slate-600 text-xs uppercase tracking-wider">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {(rows as Facture[]).map(f => {
                    const s = getStatutDisplay(f);
                    return (
                      <tr
                        key={f.id}
                        className="hover:bg-slate-50 transition-colors group cursor-pointer"
                        onClick={() => handleView(f)}
                      >
                        <td className="px-5 py-4 text-slate-500 text-xs">{formatDate(f.created_at)}</td>
                        <td className="px-5 py-4">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-bold text-indigo-700 bg-indigo-50 px-2 py-1 rounded-md">{f.reference.replace(/-\d{4}$/, "")}</span>
                            {f.source === "site_order" ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-violet-50 text-violet-600 text-[10px] font-bold rounded-full border border-violet-100">
                                <Truck className="w-3 h-3" /> Commande
                              </span>
                            ) : f.avec_livraison === 1 ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-indigo-50 text-indigo-600 text-[10px] font-bold rounded-full border border-indigo-100">
                                <Truck className="w-3 h-3" /> Livraison
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-5 py-4">
                          <div className="font-semibold text-slate-900">{f.client_nom}</div>
                        </td>
                        <td className="px-5 py-4 text-right font-semibold text-slate-900 hidden lg:table-cell">
                          {formatPrice(f.source === "site_order" ? Math.max(0, (f.sous_total ?? f.total) - (f.coupon_remise ?? 0)) : f.total)}
                        </td>
                        <td className="px-5 py-4 text-center">
                          <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${s.color}`}>{s.label}</span>
                        </td>
                        <td className="px-5 py-4 text-center">
                          {(f.statut_paiement === "paye_total" || f.statut_paiement === "paye") ? (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-700">Complet</span>
                          ) : f.statut_paiement === "acompte" && f.montant_acompte != null && f.total > 0 ? (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-700">
                              {Math.round((f.montant_acompte / f.total) * 100)}%
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-500">—</span>
                          )}
                        </td>
                        <td className="px-5 py-4 text-slate-600 text-xs hidden lg:table-cell">{f.vendeur ?? "—"}</td>
                        <td className="px-5 py-4" onClick={e => e.stopPropagation()}>
                          <div className="flex items-center justify-end gap-0.5 opacity-60 group-hover:opacity-100 transition-opacity">
                            <button onClick={() => handleView(f)} title="Voir" className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-indigo-600 transition-colors"><Eye className="w-4 h-4" /></button>
                            {canEdit && f.statut !== "annule" && <button onClick={() => handleEdit(f)} title="Modifier" className="p-1.5 rounded-lg hover:bg-amber-50 text-slate-500 hover:text-amber-600 transition-colors"><Pencil className="w-4 h-4" /></button>}
                            <button onClick={() => handlePrint(f)} title="Imprimer" className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors"><Printer className="w-4 h-4" /></button>
                            {f.source === "site_order" && f.order_id && f.order_status !== "delivered" && f.order_status !== "cancelled" && (
                              <button onClick={() => handleMarkDelivered(f.order_id!)} title="Valider la livraison" className="p-1.5 rounded-lg hover:bg-green-50 text-slate-500 hover:text-green-600 transition-colors"><PackageCheck className="w-4 h-4" /></button>
                            )}
                            {canDelete && f.source !== "site_order" && (
                              <button onClick={() => handleDelete(f)} title="Supprimer" className="p-1.5 rounded-lg hover:bg-red-50 text-slate-500 hover:text-red-600 transition-colors"><Trash2 className="w-4 h-4" /></button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between px-5 py-4 border-t border-slate-100">
                <p className="text-sm text-slate-500">Page {currentPage} sur {totalPages} · {currentTotal} résultats</p>
                <div className="flex gap-2">
                  <button disabled={offset === 0} onClick={() => paginate(offset - LIMIT)} className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 transition-all"><ChevronLeft className="w-4 h-4" /></button>
                  <button disabled={offset + LIMIT >= currentTotal} onClick={() => paginate(offset + LIMIT)} className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 transition-all"><ChevronRight className="w-4 h-4" /></button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* ════════════════════════════════════
          MODAL NOUVELLE VENTE
      ════════════════════════════════════ */}
      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center md:p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={closeModal} />
          <div className="relative bg-white md:rounded-2xl shadow-xl w-full max-w-6xl h-full md:h-auto md:max-h-[92vh] flex flex-col">

            {/* ── En-tête ── */}
            <div className="flex items-center justify-between px-4 md:px-6 py-3 md:pt-5 md:pb-4 border-b border-slate-100 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-2xl bg-amber-50 flex items-center justify-center">
                  <ShoppingCart className="w-4.5 h-4.5 text-amber-700" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-lg leading-none">Nouvelle vente</h3>
                  <p className="text-xs text-slate-400 mt-0.5">Référence générée automatiquement</p>
                </div>
              </div>
              <button onClick={closeModal} className="p-2 rounded-xl hover:bg-slate-100 text-slate-400 transition-colors">
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* ── Body: single scroll on mobile, 2 columns from md ── */}
            <div className="flex-1 min-h-0 overflow-y-auto md:overflow-hidden md:grid md:grid-cols-[3fr_2fr]">

              {/* ── Colonne gauche : Articles ── */}
              <div className="md:overflow-y-auto px-4 md:px-6 py-5 space-y-4 border-b md:border-b-0 md:border-r border-slate-100">

                <p className="text-xs font-bold text-slate-500 uppercase tracking-widest">Articles</p>

                {/* Recherche produit */}
                <div className="relative" ref={searchRef}>
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type="text"
                    placeholder={loadingStock ? "Chargement du stock…" : "Ajouter un produit…"}
                    value={prodSearch}
                    disabled={loadingStock}
                    onChange={e => { setProdSearch(e.target.value); setShowDropdown(true); }}
                    onFocus={() => setShowDropdown(true)}
                    style={{ fontSize: '16px' }}
                    className="w-full pl-9 pr-4 py-2.5 bg-slate-50 rounded-xl border border-slate-200 focus:outline-none focus:border-amber-400 transition-all disabled:opacity-50"
                  />
                  {loadingStock && <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin text-slate-400" />}

                  {showDropdown && filteredProducts.length > 0 && (
                    <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-2xl shadow-xl z-10 max-h-52 overflow-y-auto">
                      {filteredProducts.map(p => (
                        <button
                          key={`${p.produit_id}_v${p.variant_id ?? 0}`}
                          type="button"
                          disabled={p.quantite === 0}
                          onClick={() => addProduct(p)}
                          className={`w-full flex items-center gap-3 px-4 py-2.5 hover:bg-slate-50 text-left transition-colors ${p.quantite === 0 ? "opacity-40 cursor-not-allowed" : ""}`}
                        >
                          <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                            <Package className="w-4 h-4 text-slate-400" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="font-semibold text-sm text-slate-800 break-words">{p.nom}</p>
                            {p.variant_nom && (
                              <p className="text-[10px] text-violet-600 font-semibold">{p.variant_nom}</p>
                            )}
                            <p className="text-xs text-slate-400 font-mono">{p.reference}</p>
                            {p.entrepot_nom && (
                              <span className="inline-block mt-0.5 px-1.5 py-0.5 text-[10px] font-medium bg-orange-100 text-orange-600 rounded">
                                Ext. {p.entrepot_nom}
                              </span>
                            )}
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-sm font-bold text-amber-700">{formatPrice(p.prix_unitaire)}</p>
                            <p className={`text-[10px] font-semibold ${p.quantite === 0 ? "text-red-500" : p.quantite <= 3 ? "text-amber-500" : "text-emerald-600"}`}>
                              {p.quantite === 0 ? "Épuisé" : `${p.quantite} en stock`}
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                  {showDropdown && prodSearch && filteredProducts.length === 0 && !loadingStock && (
                    <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-2xl shadow-xl z-10 px-4 py-3 text-sm text-slate-400 text-center">
                      Aucun produit en stock correspondant
                    </div>
                  )}
                </div>

                {/* Panier vide */}
                {items.length === 0 && (
                  <div className="flex flex-col items-center py-6 md:py-12 text-slate-300 gap-2">
                    <ShoppingCart className="w-10 h-10" strokeWidth={1} />
                    <p className="text-sm font-semibold">Aucun article ajouté</p>
                  </div>
                )}

                {/* Liste articles */}
                {items.length > 0 && (
                  <div className="border border-slate-200 rounded-2xl overflow-hidden">
                    {/* Header — desktop only */}
                    <div className="hidden md:grid grid-cols-[minmax(0,1fr)_108px_128px_128px] gap-2 px-4 py-2 pr-8 bg-slate-50 text-[10px] font-bold uppercase tracking-widest text-slate-400">
                      <span>Produit</span>
                      <span className="text-center">Qté</span>
                      <span className="text-center">Prix unit.</span>
                      <span className="text-center">Total</span>
                    </div>
                    {items.map(item => (
                      <div key={item.item_key} className="border-t border-slate-100 hover:bg-slate-50/60">
                        {/* Desktop row */}
                        <div className="hidden md:grid relative grid-cols-[minmax(0,1fr)_108px_128px_128px] gap-2 items-center px-4 py-3 pr-8">
                          <button type="button" onClick={() => removeItem(item.item_key)}
                            className="absolute top-1.5 right-2 p-0.5 rounded-full bg-white border border-slate-200 shadow-sm text-slate-400 hover:bg-red-50 hover:text-red-500 hover:border-red-200 transition-colors">
                            <X className="w-3 h-3" />
                          </button>
                          <div className="min-w-0">
                            <p className="font-semibold text-sm text-slate-800 break-words">{item.nom}</p>
                            {item.variant_nom && (
                              <p className="text-[10px] text-violet-500 font-semibold">{item.variant_nom}</p>
                            )}
                            <p className="text-[10px] text-slate-400 font-mono">{item.reference}</p>
                          </div>
                          <div className="flex items-center gap-1 justify-center">
                            <button type="button" onClick={() => changeQty(item.item_key, -1)} disabled={item.qty <= 1}
                              className="w-6 h-6 rounded-lg bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 disabled:opacity-30 transition-colors">
                              <Minus className="w-3 h-3" />
                            </button>
                            <input type="number" min={1} max={item.stock_dispo} value={item.qty}
                              onChange={e => setQtyDirect(item.item_key, e.target.value)}
                              style={{ fontSize: '16px' }}
                              className="w-10 text-center font-bold border border-slate-200 rounded-lg py-0.5 outline-none focus:border-amber-400" />
                            <button type="button" onClick={() => changeQty(item.item_key, +1)} disabled={item.qty >= item.stock_dispo}
                              className="w-6 h-6 rounded-lg bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 disabled:opacity-30 transition-colors">
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                          <div className="bg-slate-50 border border-slate-200 rounded-xl px-2 py-1.5 text-sm text-slate-600 text-center tabular-nums">
                            {formatPrice(item.prix_unitaire)}
                          </div>
                          <div className="bg-slate-50 border border-slate-200 rounded-xl px-2 py-1.5 text-sm font-bold text-amber-700 text-center tabular-nums">
                            {formatPrice(item.prix_unitaire * item.qty)}
                          </div>
                        </div>
                        {/* Mobile card */}
                        <div className="md:hidden px-3 py-2.5">
                          <div className="flex items-start justify-between gap-2 mb-2">
                            <div className="min-w-0">
                              <p className="font-semibold text-sm text-slate-800 break-words">{item.nom}</p>
                              {item.variant_nom && (
                                <p className="text-[10px] text-violet-500 font-semibold">{item.variant_nom}</p>
                              )}
                              <p className="text-[10px] text-slate-400 font-mono">{item.reference}</p>
                            </div>
                            <button type="button" onClick={() => removeItem(item.item_key)}
                              aria-label="Retirer l'article"
                              className="shrink-0 w-9 h-9 flex items-center justify-center rounded-full bg-white border border-slate-200 text-slate-500 hover:bg-red-50 hover:text-red-500 hover:border-red-200 transition-colors">
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1">
                              <button type="button" onClick={() => changeQty(item.item_key, -1)} disabled={item.qty <= 1}
                                className="w-10 h-10 rounded-lg bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 disabled:opacity-30 transition-colors">
                                <Minus className="w-3 h-3" />
                              </button>
                              <input type="number" min={1} max={item.stock_dispo} value={item.qty}
                                onChange={e => setQtyDirect(item.item_key, e.target.value)}
                                style={{ fontSize: '16px' }}
                                className="w-14 h-10 text-center font-bold border border-slate-200 rounded-lg outline-none focus:border-amber-400" />
                              <button type="button" onClick={() => changeQty(item.item_key, +1)} disabled={item.qty >= item.stock_dispo}
                                className="w-10 h-10 rounded-lg bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 disabled:opacity-30 transition-colors">
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                            <div className="flex flex-col items-end text-xs text-slate-500 whitespace-nowrap tabular-nums">
                              <span>{formatPrice(item.prix_unitaire)} × {item.qty}</span>
                              <span className="font-bold text-amber-700 text-sm">{formatPrice(item.prix_unitaire * item.qty)}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}

                    {/* Totaux panier */}
                    <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 space-y-2">
                      <div className="flex justify-between text-xs text-slate-500">
                        <span>{items.reduce((s, i) => s + i.qty, 0)} article{items.reduce((s, i) => s + i.qty, 0) > 1 ? "s" : ""} — Sous-total</span>
                        <span className="font-semibold">{formatPrice(sousTotal)}</span>
                      </div>
                      {/* Remise globale */}
                      <div className="flex justify-between items-center text-xs text-slate-500">
                        <label className="font-semibold">Remise (FCFA)</label>
                        <input
                          type="number" min={0} max={sousTotal}
                          value={modal.remiseGlobale}
                          onChange={e => setModal(m => m ? { ...m, remiseGlobale: e.target.value } : m)}
                          placeholder="0"
                          style={{ fontSize: '16px' }}
                          className="w-28 text-right font-semibold border border-slate-200 rounded-lg px-2 py-0.5 bg-white outline-none focus:border-amber-400"
                        />
                      </div>
                      {remise > 0 && (
                        <div className="flex justify-between text-xs text-emerald-600 font-semibold">
                          <span>Économie</span><span>− {formatPrice(remise)}</span>
                        </div>
                      )}
                      <div className="flex justify-between font-display font-800 text-slate-900 text-sm border-t border-slate-200 pt-1.5">
                        <span>Total</span>
                        <span className="text-base">{formatPrice(totalVente)}</span>
                      </div>
                      {modal.statutPaiement === "acompte" && acompte > 0 && (
                        <>
                          <div className="flex justify-between text-xs text-amber-600 font-semibold">
                            <span>Acompte</span><span>{formatPrice(acompte)}</span>
                          </div>
                          <div className="flex justify-between text-xs font-bold text-red-600 border-t border-slate-200 pt-1">
                            <span>Reste à payer</span><span>{formatPrice(resteAPayer)}</span>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* ── Colonne droite : Client + Paiement ── */}
              <div className="md:overflow-y-auto px-4 md:px-6 py-5 space-y-5 flex flex-col">

                {/* Client */}
                <div>
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-3">Client</p>
                  <div className="space-y-3">

                    {/* Nom avec autocomplétion */}
                    <div ref={clientRef} className="relative">
                      <label className="block text-xs font-semibold text-slate-500 mb-1">Nom *</label>
                      <input
                        type="text"
                        value={modal.clientNom}
                        onChange={e => handleClientNomChange(e.target.value)}
                        onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
                        onFocus={() => clientSuggestions.length > 0 && setShowSuggestions(true)}
                        placeholder="Ex : WADADA"
                        autoFocus={window.matchMedia("(min-width: 768px)").matches}
                        autoComplete="off"
                        style={{ fontSize: '16px' }}
                        className="w-full px-3 py-2.5 bg-white rounded-xl border border-slate-200 focus:outline-none focus:border-amber-400 transition-all"
                      />
                      {/* Suggestions dropdown */}
                      {showSuggestions && (
                        <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
                          {clientSuggestions.map(c => (
                            <button
                              key={c.id}
                              type="button"
                              onMouseDown={() => selectClient(c)}
                              className="w-full flex items-center gap-3 px-3 py-2.5 hover:bg-amber-50 transition-colors text-left"
                            >
                              <UserCheck className="w-4 h-4 text-amber-500 shrink-0" />
                              <div>
                                <p className="text-sm font-semibold text-slate-800">{c.nom}</p>
                                {c.telephone && <p className="text-xs text-slate-400">{c.telephone}</p>}
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                      {/* Badge client existant sélectionné */}
                      {!isNewClient && modal.clientNom && !showSuggestions && (
                        <p className="mt-1 text-xs text-emerald-600 flex items-center gap-1">
                          <UserCheck className="w-3 h-3" /> Client enregistré{hasFullPhone(modal.clientTel) && `, WhatsApp : ${modal.clientTel}`}
                        </p>
                      )}
                    </div>

                    {/* Téléphone — nouveau client, ou client enregistré sans numéro complet */}
                    {(isNewClient || phoneMissing) && modal.clientNom.trim().length >= 2 && (
                      <div>
                        <label className="block text-xs font-semibold text-slate-500 mb-1">
                          Numéro WhatsApp * <span className="font-normal text-slate-400">({phoneMissing ? "numéro à compléter" : "nouveau client"})</span>
                        </label>
                        <input
                          type="tel"
                          value={modal.clientTel}
                          onChange={e => setModal(m => m ? { ...m, clientTel: e.target.value } : m)}
                          placeholder="+228 90 00 00 00"
                          style={{ fontSize: '16px' }}
                          className="w-full px-3 py-2.5 bg-white rounded-xl border border-amber-300 focus:outline-none focus:border-amber-500 transition-all"
                        />
                        <p className="mt-1 text-xs text-amber-600">
                          Ce numéro recevra les messages de vente et de relance. Le client sera enregistré automatiquement.
                        </p>
                      </div>
                    )}

                    {dette && (
                      <div role="status" className="flex items-start gap-2 px-3 py-2.5 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                        <p>
                          <span className="font-bold">Ce client doit déjà {formatPrice(dette.montant)}</span>
                          {dette.factures > 1 && ` sur ${dette.factures} factures`}
                          {dette.jours_retard > 0
                            ? `, avec ${dette.jours_retard} j de retard.`
                            : dette.depuis && `, depuis le ${dette.depuis.split("-").reverse().join("/")}.`}
                        </p>
                      </div>
                    )}

                  </div>
                </div>

                {/* Livraison */}
                <div>
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-3">Livraison</p>
                  <label className="flex items-center gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={modal.avecLivraison}
                      onChange={e => setModal(m => m ? {
                        ...m,
                        avecLivraison: e.target.checked,
                        ...(e.target.checked ? { statutPaiement: "non_paye" } : {}),
                      } : m)}
                      className="w-4 h-4 rounded border-slate-300 accent-indigo-600"
                    />
                    <span className="text-sm font-semibold text-slate-700 flex items-center gap-1.5">
                      <Truck className="w-3.5 h-3.5 text-indigo-500" /> Livraison à domicile
                    </span>
                  </label>

                  {modal.avecLivraison && (
                    <div className="mt-3 space-y-2.5 p-3 bg-indigo-50 border border-indigo-100 rounded-xl">
                      <div>
                        <label className="block text-[10px] font-bold text-indigo-600 uppercase tracking-wide mb-1">Adresse de livraison</label>
                        <input type="text" value={modal.adresseLivraison}
                          onChange={e => setModal(m => m ? { ...m, adresseLivraison: e.target.value } : m)}
                          placeholder="Ex : Lomé, Tokoin, rue 123…"
                          style={{ fontSize: '16px' }}
                          className="w-full px-3 py-2 bg-white rounded-lg border border-indigo-200 focus:border-indigo-400 outline-none" />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-indigo-600 uppercase tracking-wide mb-1">Contact à livrer</label>
                        <input type="text" value={modal.contactLivraison}
                          onChange={e => setModal(m => m ? { ...m, contactLivraison: e.target.value } : m)}
                          placeholder="+228 90 00 00 00"
                          style={{ fontSize: '16px' }}
                          className="w-full px-3 py-2 bg-white rounded-lg border border-indigo-200 focus:border-indigo-400 outline-none" />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-indigo-600 uppercase tracking-wide mb-1">Lien de localisation</label>
                        <input type="text" value={modal.lienLocalisation}
                          onChange={e => setModal(m => m ? { ...m, lienLocalisation: e.target.value } : m)}
                          placeholder="https://maps.app.goo.gl/..."
                          style={{ fontSize: '16px' }}
                          className="w-full px-3 py-2 bg-white rounded-lg border border-indigo-200 focus:border-indigo-400 outline-none" />
                        {modal.lienLocalisation && <MapPreview url={modal.lienLocalisation} />}
                      </div>
                    </div>
                  )}
                </div>

                {/* Mode de paiement */}
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase tracking-widest mb-2">Mode de paiement</label>
                  <select
                    value={modal.modePaiement}
                    onChange={e => setModal(m => m ? { ...m, modePaiement: e.target.value } : m)}
                    style={{ fontSize: '16px' }}
                    className="w-full px-3 py-2.5 bg-white rounded-xl border border-slate-200 focus:outline-none focus:border-amber-400 transition-all font-semibold text-slate-700"
                  >
                    {MODES_PAIEMENT.map(mode => (
                      <option key={mode.value} value={mode.value}>{mode.label}</option>
                    ))}
                  </select>
                </div>

                {/* Statut paiement */}
                <div>
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-2">Statut du paiement</p>
                  <div className="grid grid-cols-3 gap-2">
                    {STATUTS_PAIEMENT.map(s => (
                      <button
                        key={s.value}
                        type="button"
                        aria-pressed={modal.statutPaiement === s.value}
                        onClick={() => setModal(m => m ? { ...m, statutPaiement: s.value, error: "" } : m)}
                        className={`min-h-11 px-2 rounded-xl border text-sm font-semibold leading-tight transition-colors ${
                          modal.statutPaiement === s.value ? s.color : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Vente à crédit : acompte ou non payé */}
                {isCredit && (
                  <section aria-labelledby="vente-credit" className="p-4 bg-amber-50 border border-amber-200 rounded-2xl space-y-4">
                    <h4 id="vente-credit" className="font-bold text-amber-800">Vente à crédit</h4>

                    {modal.statutPaiement === "acompte" && (
                      <label className="block">
                        <span className="block text-sm font-semibold text-slate-700 mb-1">Montant de l&apos;acompte (FCFA) *</span>
                        <input type="number" inputMode="numeric" min={1} max={totalVente} value={modal.montantAcompte}
                          onChange={e => setModal(m => m ? { ...m, montantAcompte: e.target.value } : m)}
                          placeholder="0"
                          style={{ fontSize: '16px' }}
                          className="w-full px-3 py-2.5 bg-white rounded-xl border border-amber-300 focus:border-amber-500 outline-none font-bold tabular-nums" />
                      </label>
                    )}

                    <div>
                      <p className="text-sm font-semibold text-slate-700 mb-1">Échéance du solde *</p>
                      <EcheancePicker value={modal.dateEcheance} onChange={date => setModal(m => m ? { ...m, dateEcheance: date } : m)} />
                    </div>

                    <dl className="space-y-1.5 text-sm text-slate-700 tabular-nums">
                      <div className="flex justify-between gap-3">
                        <dt>Reste à payer</dt>
                        <dd className="font-bold">{formatPrice(resteCredit)}</dd>
                      </div>
                      {dette && (
                        <>
                          <div className="flex justify-between gap-3">
                            <dt>Dette actuelle</dt>
                            <dd className="font-bold">{formatPrice(dette.montant)}</dd>
                          </div>
                          <div className="flex justify-between gap-3 pt-1.5 border-t border-amber-200 text-red-700 font-bold">
                            <dt>Dette après cette vente</dt>
                            <dd>{formatPrice(dette.montant + resteCredit)}</dd>
                          </div>
                        </>
                      )}
                    </dl>
                  </section>
                )}

                {/* Note */}
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1.5">Note <span className="font-normal text-slate-400">(optionnel)</span></label>
                  <textarea rows={2} value={modal.note}
                    onChange={e => setModal(m => m ? { ...m, note: e.target.value } : m)}
                    placeholder="Remarques…"
                    style={{ fontSize: '16px' }}
                    className="w-full px-3 py-2.5 bg-white rounded-xl border border-slate-200 focus:outline-none focus:border-amber-400 transition-all resize-none" />
                </div>

                <div className="hidden md:block mt-auto space-y-3">{saleActions}</div>
              </div>
            </div>

            {/* ── Mobile footer: total and actions always visible ── */}
            <div className="md:hidden shrink-0 border-t border-slate-200 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] space-y-3">
              <p className="flex items-center justify-between text-sm text-slate-600">
                <span>Total</span>
                <span className="text-lg font-bold text-slate-900 tabular-nums">{formatPrice(totalVente)}</span>
              </p>
              {saleActions}
            </div>
          </div>
        </div>
      )}


      {/* ════════════════════════════════════
          MODAL MODIFIER VENTE
      ════════════════════════════════════ */}
      {editState && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setEditState(null)} />
          <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-slate-100">
              <div>
                <h3 className="font-bold text-slate-900 text-lg">Modifier la vente</h3>
                <p className="text-xs text-slate-400 font-mono mt-0.5">{editState.facture.reference.replace(/-\d{4}$/, "")}</p>
              </div>
              <button onClick={() => setEditState(null)} className="p-2 rounded-xl hover:bg-slate-100 text-slate-500 transition-colors"><X className="w-4 h-4" /></button>
            </div>
            <div className="px-6 py-5 space-y-4">
              {/* Statut facture: "Payé" and "Annulé" are the result of a payment or a cancellation */}
              {["brouillon", "valide"].includes(editState.facture.statut) && (
                <div>
                  <p className="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">Statut</p>
                  <div className="grid grid-cols-2 gap-2">
                    {FACTURE_STATUTS.map(s => (
                      <button key={s.value} type="button"
                        aria-pressed={editState.statut === s.value}
                        onClick={() => setEditState(p => p ? { ...p, statut: s.value } : p)}
                        className={`px-3 py-2 rounded-xl border text-xs font-semibold transition-all ${editState.statut === s.value ? `${s.color} border-current ring-2 ring-offset-1 ring-current` : "border-slate-200 text-slate-500 hover:bg-slate-50"}`}>
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {/* Paiement: recorded on the sale page, so that the cash register is updated */}
              {editState.facture.source !== "site_order" && !isPaid(editState.facture) && (
                <div className="flex items-center justify-between gap-3 p-3 bg-amber-50 border border-amber-200 rounded-xl">
                  <p className="text-sm text-amber-800">
                    {editState.facture.statut_paiement === "acompte" ? "Acompte versé, solde à encaisser." : "Vente non payée."}
                  </p>
                  <button type="button" onClick={() => router.push(`/admin/ventes/${editState.facture.id}?encaisser=1`)}
                    className="shrink-0 px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 transition-colors">
                    Encaisser
                  </button>
                </div>
              )}
              {/* Mode paiement */}
              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">Mode de paiement</label>
                <div className="grid grid-cols-2 gap-2">
                  {MODES_PAIEMENT.map(m => (
                    <button key={m.value}
                      onClick={() => setEditState(p => p ? { ...p, mode_paiement: m.value } : p)}
                      className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-semibold transition-all ${editState.mode_paiement === m.value ? "border-amber-400 bg-amber-50 text-amber-700 ring-2 ring-offset-1 ring-amber-300" : "border-slate-200 text-slate-500 hover:bg-slate-50"}`}>
                      <m.icon className="w-3.5 h-3.5" /> {m.label}
                    </button>
                  ))}
                </div>
              </div>
              {editState.error && (
                <div className="flex items-center gap-2 px-3 py-2.5 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm">
                  <AlertTriangle className="w-4 h-4 shrink-0" /> {editState.error}
                </div>
              )}
              <div className="flex gap-2 pt-1">
                <button onClick={submitEdit} disabled={editState.saving}
                  className="flex-1 flex items-center justify-center gap-2 py-3 rounded-2xl bg-amber-500 text-white font-bold text-sm hover:bg-amber-600 disabled:opacity-50 transition-all">
                  {editState.saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  Enregistrer
                </button>
                <button onClick={() => setEditState(null)}
                  className="px-4 py-3 rounded-2xl border border-slate-200 text-slate-600 text-sm font-semibold hover:bg-slate-50 transition-colors">
                  Annuler
                </button>
              </div>
              {editState.facture.source !== "site_order" && (
                <button type="button" onClick={() => openCancel(editState.facture)}
                  className="w-full py-2.5 text-sm font-semibold text-red-600 hover:bg-red-50 rounded-xl transition-colors">
                  Annuler la vente…
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ════════════════════════════════════
          MODAL ANNULER VENTE
      ════════════════════════════════════ */}
      {cancelState && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => !cancelState.saving && setCancelState(null)} />
          <div role="dialog" aria-modal="true" aria-labelledby="annuler-vente"
            className="relative bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <div className="px-6 pt-5 pb-4 border-b border-slate-100">
              <h3 id="annuler-vente" className="font-bold text-slate-900 text-lg">Annuler cette vente ?</h3>
              <p className="text-sm text-slate-500 mt-0.5">{cancelState.facture.client_nom} · {cancelState.facture.reference}</p>
            </div>
            <div className="px-6 py-5 space-y-4 text-sm">
              {!cancelState.preview && !cancelState.error && (
                <p className="flex items-center gap-2 text-slate-500"><Loader2 className="w-4 h-4 animate-spin" /> Calcul en cours…</p>
              )}
              {cancelState.preview && (
                <>
                  <div>
                    <p className="font-semibold text-slate-700 mb-1">Stock rendu à la boutique</p>
                    {cancelState.preview.stock.length === 0 ? (
                      <p className="text-slate-500">Aucun</p>
                    ) : (
                      <ul className="space-y-1 text-slate-600">
                        {cancelState.preview.stock.map((item, i) => (
                          <li key={i} className="flex justify-between gap-3"><span>{item.nom}</span><span className="font-semibold">+{item.qty}</span></li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <p className="flex justify-between gap-3 pt-3 border-t border-slate-100">
                    <span className="font-semibold text-slate-700">Retiré de la caisse aujourd&apos;hui</span>
                    <span className="font-bold text-red-600 tabular-nums">{formatPrice(Math.max(0, cancelState.preview.caisse))}</span>
                  </p>
                  <p className="text-slate-500">L&apos;annulation est définitive. La vente reste visible dans l&apos;historique.</p>
                </>
              )}
              {cancelState.error && (
                <div role="alert" className="flex items-center gap-2 px-3 py-2.5 bg-red-50 border border-red-200 rounded-xl text-red-700">
                  <AlertTriangle className="w-4 h-4 shrink-0" /> {cancelState.error}
                </div>
              )}
              <div className="flex gap-2 pt-1">
                <button type="button" onClick={submitCancel} disabled={!cancelState.preview || cancelState.saving}
                  className="flex-1 flex items-center justify-center gap-2 py-3 rounded-2xl bg-red-600 text-white font-bold hover:bg-red-700 disabled:opacity-50 transition-all">
                  {cancelState.saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  Annuler la vente
                </button>
                <button type="button" onClick={() => setCancelState(null)} disabled={cancelState.saving}
                  className="px-4 py-3 rounded-2xl border border-slate-200 text-slate-600 font-semibold hover:bg-slate-50 transition-colors">
                  Garder
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Print overlay ── */}
      {printFacture && (() => {
        const parsedItems = (() => {
          try { return JSON.parse(printFacture.items); } catch { return []; }
        })();
        return (
          <BoutiqueDocPrint
            type="facture"
            format="A4"
            reference={printFacture.reference}
            date={printFacture.created_at}
            client_nom={printFacture.client_nom}
            client_tel={printFacture.client_tel}
            items={parsedItems}
            sous_total={printFacture.sous_total}
            remise={printFacture.remise}
            total={printFacture.total}
            mode_paiement={printFacture.mode_paiement}
            statut_paiement={printFacture.statut_paiement}
            adresse_livraison={printFacture.adresse_livraison}
            note={printFacture.note}
            onClose={() => setPrintFacture(null)}
          />
        );
      })()}
    </div>
  );
}
