"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import { formatPrice } from "@/lib/utils";
import {
  Edit2, Trash2, X, Check, Loader2, AlertTriangle,
  Plus, Minus, Search, Link2, Smartphone, CreditCard,
} from "lucide-react";

interface OrderItem {
  id?:           number;
  variantId?:    number | null;
  nom:           string;
  reference?:    string;
  qty:           number;
  prix_unitaire: number;
  total:         number;
}

interface Product {
  id: number; variantId: number | null; nom: string; reference: string;
  prix_unitaire: number; stock: number | null; // null: kept by a supplier
}

interface Order {
  id:                  number;
  reference:           string;
  nom:                 string;
  telephone:           string;
  adresse:             string;
  zone_livraison:      string;
  delivery_fee:        number;
  note:                string;
  subtotal:            number;
  total:               number;
  status:              string;
  statut_paiement:     string | null;
  lien_localisation:   string;
  items:               OrderItem[];
  payment_mode?:       string | null;
  mm_transaction_ref?: string | null;
}

/* ── Delivery status options ── */
const DELIVERY_OPTIONS = [
  { value: "pending",   label: "En attente", cls: "bg-slate-100 text-slate-600" },
  { value: "confirmed", label: "Confirmée",  cls: "bg-blue-100 text-blue-700" },
  { value: "shipped",   label: "Expédiée",   cls: "bg-amber-100 text-amber-700" },
  { value: "delivered", label: "Livrée",     cls: "bg-green-100 text-green-700" },
  { value: "cancelled", label: "Annulée",    cls: "bg-red-100 text-red-600" },
];

/* ── Delivery status selector ── */
function DeliveryStatusSelect({ orderId, current }: { orderId: number; current: string }) {
  const router  = useRouter();
  const [val,    setVal]    = useState(current ?? "pending");
  const [saving, setSaving] = useState(false);

  const opt = DELIVERY_OPTIONS.find(o => o.value === val) ?? DELIVERY_OPTIONS[0];

  async function change(v: string) {
    const previous = val;
    setSaving(true);
    setVal(v);
    const res = await fetch(`/api/admin/orders/${orderId}`, {
      method:  "PATCH",
      headers: { "Content-Type": "application/json" },
      body:    JSON.stringify({ status: v }),
      credentials: "include",
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setVal(previous);
      alert(data.error ?? "Statut non modifié. Réessayez.");
    }
    setSaving(false);
    router.refresh();
  }

  return (
    <select
      value={val}
      onChange={e => change(e.target.value)}
      disabled={saving}
      className={`px-3 py-1.5 rounded-xl text-xs font-semibold border-0 outline-none cursor-pointer w-full ${opt.cls}`}
    >
      {DELIVERY_OPTIONS.map(o => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  );
}

/* ── Delete confirm ── */
function DeleteConfirm({ orderId, reference }: { orderId: number; reference: string }) {
  const router   = useRouter();
  const [open,    setOpen]    = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleDelete() {
    setLoading(true);
    await fetch(`/api/admin/orders/${orderId}`, {
      method:      "DELETE",
      credentials: "include",
    });
    router.push("/admin/orders");
    router.refresh();
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="flex items-center justify-center gap-2 w-full px-4 py-2.5 rounded-xl bg-red-50 text-red-600 hover:bg-red-100 text-sm font-bold transition-colors"
      >
        <Trash2 className="w-4 h-4" /> Supprimer la commande
      </button>
    );
  }

  return (
    <div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-xl px-4 py-2">
      <AlertTriangle className="w-4 h-4 text-red-500 shrink-0" />
      <span className="text-sm text-red-700 font-semibold flex-1">Supprimer {reference} ?</span>
      <button
        onClick={handleDelete}
        disabled={loading}
        className="px-3 py-1 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-60 transition-colors flex items-center gap-1"
      >
        {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
        Confirmer
      </button>
      <button
        onClick={() => setOpen(false)}
        className="p-1 rounded-lg hover:bg-red-200 text-red-400 transition-colors"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

/* ── Edit modal ── */
function EditModal({ order, onClose }: { order: Order; onClose: () => void }) {
  const router = useRouter();
  const [nom,               setNom]               = useState(order.nom);
  const [telephone,         setTelephone]         = useState(order.telephone);
  const [adresse,           setAdresse]           = useState(order.adresse);
  const [zone,              setZone]              = useState(order.zone_livraison);
  const [note,              setNote]              = useState(order.note ?? "");
  const [lienLocalisation,  setLienLocalisation]  = useState(order.lien_localisation ?? "");
  const [deliveryFee,       setDeliveryFee]       = useState(Number(order.delivery_fee));
  const [items,             setItems]             = useState<OrderItem[]>(order.items.map(i => ({ ...i, qty: Number(i.qty), prix_unitaire: Number(i.prix_unitaire), total: Number(i.total) })));
  const [saving,            setSaving]            = useState(false);
  const [error,             setError]             = useState("");

  // Product search state
  const [query,     setQuery]     = useState("");
  const [results,   setResults]   = useState<Product[]>([]);
  const [searching, setSearching] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleSearch = useCallback((q: string) => {
    setQuery(q);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!q.trim()) { setResults([]); return; }
    debounceRef.current = setTimeout(async () => {
      setSearching(true);
      try {
        const r = await fetch(`/api/admin/products/search?q=${encodeURIComponent(q)}`);
        const j = await r.json();
        setResults(j.products ?? []);
      } finally { setSearching(false); }
    }, 300);
  }, []);

  function addProduct(p: Product) {
    setItems(prev => {
      const idx = prev.findIndex(i => i.id ? i.id === p.id && (i.variantId ?? null) === p.variantId : i.nom === p.nom);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], qty: next[idx].qty + 1, total: (next[idx].qty + 1) * next[idx].prix_unitaire };
        return next;
      }
      return [...prev, { id: p.id, variantId: p.variantId, nom: p.nom, reference: p.reference, qty: 1, prix_unitaire: p.prix_unitaire, total: p.prix_unitaire }];
    });
    setQuery(""); setResults([]);
  }

  function updateItem(idx: number, field: "qty" | "prix_unitaire", raw: string) {
    const val = field === "qty" ? Math.max(1, parseInt(raw) || 1) : Math.max(0, parseFloat(raw) || 0);
    setItems(prev => {
      const next = [...prev];
      next[idx] = { ...next[idx], [field]: val, total: field === "qty" ? val * next[idx].prix_unitaire : next[idx].qty * val };
      return next;
    });
  }

  function removeItem(idx: number) {
    setItems(prev => prev.filter((_, i) => i !== idx));
  }

  const subtotal = items.reduce((s, i) => s + i.total, 0);
  const total    = subtotal + deliveryFee;

  async function handleSave() {
    if (!telephone.trim()) { setError("Le téléphone est requis."); return; }
    if (items.length === 0) { setError("Au moins un article requis."); return; }
    setError("");
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/orders/${order.id}`, {
        method:  "PATCH",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({ field: "update", nom, telephone, adresse, zone_livraison: zone, note, lien_localisation: lienLocalisation, delivery_fee: deliveryFee, items }),
        credentials: "include",
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error);
      onClose();
      router.refresh();
    } catch (err) {
      setError((err as Error).message || "Erreur lors de la sauvegarde.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-4 overflow-y-auto">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-2xl bg-white rounded-3xl shadow-2xl my-6">

        {/* Modal header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <h2 className="font-bold text-slate-900">Modifier la commande {order.reference}</h2>
          <button onClick={onClose} className="p-2 rounded-xl hover:bg-slate-100 text-slate-400 transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[70vh] overflow-y-auto">

          {/* Client info */}
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-slate-400 mb-3">Informations client</p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Nom</label>
                <input value={nom} onChange={e => setNom(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 focus:border-emerald-500 focus:outline-none"
                  placeholder="Nom du client" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Téléphone *</label>
                <input value={telephone} onChange={e => setTelephone(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 focus:border-emerald-500 focus:outline-none"
                  placeholder="+228..." />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Adresse</label>
                <input value={adresse} onChange={e => setAdresse(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 focus:border-emerald-500 focus:outline-none"
                  placeholder="Adresse" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Zone</label>
                <input value={zone} onChange={e => setZone(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 focus:border-emerald-500 focus:outline-none"
                  placeholder="Zone de livraison" />
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-semibold text-slate-600 mb-1">Note</label>
                <textarea value={note} onChange={e => setNote(e.target.value)} rows={2}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 focus:border-emerald-500 focus:outline-none resize-none"
                  placeholder="Note ou instruction particulière" />
              </div>
            </div>
          </div>

          {/* Lien localisation */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1 flex items-center gap-1">
              <Link2 className="w-3.5 h-3.5" /> Lien de localisation (Maps)
            </label>
            <input value={lienLocalisation} onChange={e => setLienLocalisation(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 focus:border-emerald-500 focus:outline-none"
              placeholder="https://maps.google.com/..." />
          </div>

          {/* Articles */}
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-slate-400 mb-3">Articles</p>

            {/* Product search */}
            <div className="relative mb-3">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={e => handleSearch(e.target.value)}
                placeholder="Rechercher un produit à ajouter…"
                className="w-full pl-9 pr-4 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-emerald-400"
                autoComplete="off"
              />
              {searching && <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 animate-spin" />}
              {results.length > 0 && (
                <div className="absolute z-20 w-full mt-1 bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden">
                  {results.map(p => (
                    <button key={`${p.id}_${p.variantId ?? 0}`} type="button" onClick={() => addProduct(p)}
                      className="w-full flex items-center justify-between px-4 py-3 hover:bg-emerald-50 text-left transition-colors">
                      <div>
                        <p className="font-semibold text-sm text-slate-800">{p.nom}</p>
                        <p className="text-xs text-slate-400">{p.reference} · {p.stock === null ? "chez le fournisseur" : `stock boutique : ${p.stock}`}</p>
                      </div>
                      <span className="text-sm font-bold text-emerald-700">{formatPrice(p.prix_unitaire)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              {items.map((item, idx) => (
                <div key={idx} className="flex items-center gap-2 bg-slate-50 rounded-xl p-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-800 truncate">{item.nom}</p>
                    {item.reference && <p className="text-xs text-slate-400">{item.reference}</p>}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button onClick={() => updateItem(idx, "qty", String(item.qty - 1))}
                      className="w-6 h-6 rounded-lg bg-white border border-slate-200 flex items-center justify-center hover:bg-slate-100 transition-colors">
                      <Minus className="w-3 h-3 text-slate-500" />
                    </button>
                    <span className="w-7 text-center text-sm font-bold text-slate-800">{item.qty}</span>
                    <button onClick={() => updateItem(idx, "qty", String(item.qty + 1))}
                      className="w-6 h-6 rounded-lg bg-white border border-slate-200 flex items-center justify-center hover:bg-slate-100 transition-colors">
                      <Plus className="w-3 h-3 text-slate-500" />
                    </button>
                  </div>
                  <div className="shrink-0">
                    <input
                      type="number"
                      value={item.prix_unitaire}
                      onChange={e => updateItem(idx, "prix_unitaire", e.target.value)}
                      className="w-24 px-2 py-1 text-sm text-right rounded-lg border border-slate-200 focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <p className="w-20 text-right text-sm font-bold text-slate-900 shrink-0">
                    {formatPrice(item.total)}
                  </p>
                  <button onClick={() => removeItem(idx)}
                    className="p-1.5 rounded-lg hover:bg-red-50 text-slate-300 hover:text-red-500 transition-colors shrink-0">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Frais livraison + totaux */}
          <div className="bg-slate-50 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-sm text-slate-600 font-semibold">Frais de livraison</label>
              <input
                type="number"
                value={deliveryFee}
                onChange={e => setDeliveryFee(Math.max(0, parseFloat(e.target.value) || 0))}
                className="w-28 px-2 py-1 text-sm text-right rounded-lg border border-slate-200 focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div className="flex items-center justify-between text-sm text-slate-500">
              <span>Sous-total</span><span>{formatPrice(subtotal)}</span>
            </div>
            <div className="flex items-center justify-between font-bold text-slate-900 pt-2 border-t border-slate-200">
              <span>Total</span><span className="text-emerald-700">{formatPrice(total)}</span>
            </div>
          </div>

          {error && <p className="text-sm text-red-600 font-medium">{error}</p>}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-100">
          <button onClick={onClose}
            className="px-5 py-2 rounded-xl bg-slate-100 text-slate-600 text-sm font-semibold hover:bg-slate-200 transition-colors">
            Annuler
          </button>
          <button onClick={handleSave} disabled={saving}
            className="flex items-center gap-2 px-5 py-2 rounded-xl bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 disabled:opacity-60 transition-colors">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            {saving ? "Sauvegarde…" : "Enregistrer"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Payment plan block ── */
interface Tranche {
  id: number; numero: number; montant: number;
  date_echeance: string; date_paiement: string | null;
  statut: "en_attente" | "payee" | "en_retard";
  mode_paiement: string | null; note: string | null;
}
interface Plan {
  id: number; nb_tranches: number; montant_total: number;
  montant_tranche: number; statut: string; tranches: Tranche[];
}

const MODE_OPTIONS = [
  { value: "especes", label: "💵 Espèces" },
  { value: "moov",    label: "🟠 Moov Money" },
  { value: "yas",     label: "🔵 Mixx by Yas" },
];

function PaymentPlanBlock({ orderId, orderStatus }: { orderId: number; orderStatus: string }) {
  const router = useRouter();
  const [plan,    setPlan]    = useState<Plan | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving,  setSaving]  = useState<number | null>(null); // tranche id being saved
  const [modes,   setModes]   = useState<Record<number, string>>({});

  useEffect(() => {
    if (orderStatus !== "plan_paiement") return;
    fetch(`/api/admin/payment-plans/order/${orderId}`, { credentials: "include" })
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d?.plan) setPlan(d.plan); })
      .catch(() => {});
  }, [orderId, orderStatus]);

  if (orderStatus !== "plan_paiement" || !plan) return null;

  const paid  = plan.tranches.filter(t => t.statut === "payee").length;
  const total = plan.tranches.length;

  async function markPaid(tranche: Tranche) {
    const mode = modes[tranche.id] ?? "especes";
    setSaving(tranche.id);
    try {
      await fetch(`/api/admin/payment-tranches/${tranche.id}`, {
        method:  "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ paid: true, mode_paiement: mode }),
      });
      setPlan(p => p ? {
        ...p,
        tranches: p.tranches.map(t =>
          t.id === tranche.id
            ? { ...t, statut: "payee", date_paiement: new Date().toISOString(), mode_paiement: mode }
            : t
        ),
      } : p);
      router.refresh();
    } finally { setSaving(null); }
  }

  async function markUnpaid(tranche: Tranche) {
    setSaving(tranche.id);
    try {
      await fetch(`/api/admin/payment-tranches/${tranche.id}`, {
        method:  "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ paid: false }),
      });
      setPlan(p => p ? {
        ...p,
        tranches: p.tranches.map(t =>
          t.id === tranche.id
            ? { ...t, statut: "en_attente", date_paiement: null, mode_paiement: null }
            : t
        ),
      } : p);
      router.refresh();
    } finally { setSaving(null); }
  }

  return (
    <div className="bg-white rounded-2xl border border-slate-100 p-5 space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <CreditCard className="w-4 h-4 text-violet-600" />
          <h2 className="font-bold text-slate-700">Plan de paiement</h2>
        </div>
        <span className="text-xs font-bold text-violet-700 bg-violet-100 px-2.5 py-1 rounded-full">
          {paid}/{total} tranches
        </span>
      </div>

      {/* Progress bar */}
      <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
        <div
          className="h-full bg-violet-500 rounded-full transition-all"
          style={{ width: `${total > 0 ? (paid / total) * 100 : 0}%` }}
        />
      </div>

      {/* Tranches */}
      <div className="space-y-3">
        {plan.tranches.map(t => (
          <div key={t.id} className={`rounded-xl border p-3 space-y-2 ${
            t.statut === "payee" ? "border-green-200 bg-green-50" : "border-slate-200 bg-slate-50"
          }`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 ${
                  t.statut === "payee" ? "bg-green-500 text-white" : "bg-slate-300 text-slate-600"
                }`}>
                  {t.statut === "payee" ? <Check className="w-3 h-3" /> : t.numero}
                </div>
                <div>
                  <p className="text-sm font-bold text-slate-900">{formatPrice(t.montant)}</p>
                  <p className="text-[10px] text-slate-400">
                    Échéance : {new Date(t.date_echeance).toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "numeric" })}
                  </p>
                </div>
              </div>
              {t.statut === "payee" ? (
                <div className="text-right">
                  <p className="text-[10px] font-bold text-green-600 uppercase">Payée</p>
                  <p className="text-[10px] text-slate-400">
                    {t.mode_paiement ? MODE_OPTIONS.find(m => m.value === t.mode_paiement)?.label ?? t.mode_paiement : ""}
                  </p>
                  <button
                    onClick={() => markUnpaid(t)}
                    disabled={saving === t.id}
                    className="text-[10px] text-slate-400 hover:text-red-500 underline mt-0.5"
                  >
                    Annuler
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <select
                    value={modes[t.id] ?? "especes"}
                    onChange={e => setModes(m => ({ ...m, [t.id]: e.target.value }))}
                    className="text-xs rounded-lg border border-slate-200 bg-white px-2 py-1 focus:outline-none focus:border-violet-400"
                  >
                    {MODE_OPTIONS.map(o => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                  <button
                    onClick={() => markPaid(t)}
                    disabled={saving === t.id}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 disabled:opacity-60 text-white text-xs font-bold transition-colors"
                  >
                    {saving === t.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                    Marquer payée
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {plan.statut === "solde" && (
        <div className="flex items-center gap-2 text-xs font-semibold text-green-700 bg-green-50 border border-green-200 rounded-xl px-3 py-2">
          <Check className="w-4 h-4" /> Plan soldé — commande confirmée automatiquement
        </div>
      )}
    </div>
  );
}

/* ── Confirm MM payment button ── */
function ConfirmMMPayment({ order }: { order: Order }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [done,    setDone]    = useState(false);
  const [error,   setError]   = useState<string>("");

  const isMmDirect = order.payment_mode === "moov_direct" || order.payment_mode === "yas_direct";
  const alreadyPaid = order.statut_paiement === "paye";
  if (!isMmDirect || alreadyPaid) return null;

  const label = order.payment_mode === "moov_direct" ? "Moov Money" : "Mixx by Yas";

  async function confirm() {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/orders/${order.id}`, {
        method:  "PATCH",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({ field: "confirm_mm" }),
        credentials: "include",
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? `Erreur ${res.status}`);
        return;
      }
      setDone(true);
      router.refresh();
    } catch {
      setError("Erreur réseau.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="bg-orange-50 border border-orange-200 rounded-2xl p-5 space-y-3">
      <div className="flex items-center gap-2">
        <Smartphone className="w-4 h-4 text-orange-600 shrink-0" />
        <h2 className="font-bold text-orange-800">Paiement {label} à vérifier</h2>
      </div>
      {order.mm_transaction_ref && (
        <div className="bg-white border border-orange-100 rounded-xl overflow-hidden">
          {order.mm_transaction_ref.startsWith("http") ? (
            <>
              <p className="text-[10px] text-slate-400 uppercase tracking-wider font-medium px-3 pt-2 pb-1">
                Capture d'écran confirmation client
              </p>
              <a href={order.mm_transaction_ref} target="_blank" rel="noreferrer" title="Ouvrir en grand">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={order.mm_transaction_ref}
                  alt="Confirmation paiement"
                  className="w-full max-h-64 object-contain bg-slate-50 hover:opacity-90 transition-opacity cursor-zoom-in"
                />
              </a>
            </>
          ) : (
            <div className="px-3 py-2">
              <p className="text-[10px] text-slate-400 uppercase tracking-wider font-medium">ID transaction client</p>
              <p className="font-mono text-sm font-bold text-slate-800">{order.mm_transaction_ref}</p>
            </div>
          )}
        </div>
      )}
      <p className="text-xs text-orange-700 leading-relaxed">
        Vérifiez le paiement sur votre téléphone {label}, puis confirmez.
      </p>
      {error && <p className="text-xs text-red-600 font-medium bg-red-50 rounded-lg px-3 py-2">{error}</p>}
      <button
        onClick={confirm}
        disabled={loading || done}
        className="flex items-center justify-center gap-2 w-full py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 disabled:opacity-60 text-white text-sm font-bold transition-colors"
      >
        {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
        {done ? "Paiement confirmé ✓" : "Confirmer le paiement reçu"}
      </button>
    </div>
  );
}

/* ── Main export ── */
export default function OrderDetailActions({ order }: { order: Order }) {
  const [editOpen, setEditOpen] = useState(false);

  return (
    <>
      {/* Payment plan tranches */}
      <PaymentPlanBlock orderId={order.id} orderStatus={order.status} />

      {/* Confirm MM payment */}
      <ConfirmMMPayment order={order} />


      {/* Modifier + Supprimer */}
      <div className="bg-white rounded-2xl border border-slate-100 p-5 space-y-3">
        <h2 className="font-bold text-slate-700">Actions</h2>
        <div className="flex flex-col gap-2">
          <button
            onClick={() => setEditOpen(true)}
            className="flex items-center justify-center gap-2 w-full px-4 py-2.5 rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 text-sm font-bold transition-colors"
          >
            <Edit2 className="w-4 h-4" /> Modifier la commande
          </button>
          <DeleteConfirm orderId={order.id} reference={order.reference} />
        </div>
      </div>

      {/* Edit modal */}
      {editOpen && <EditModal order={order} onClose={() => setEditOpen(false)} />}
    </>
  );
}
