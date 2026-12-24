"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { Send, Loader2, CheckCircle2, Search, X, Package } from "lucide-react";
import PageHeader from "@/components/admin/PageHeader";
import { Confirmation, Erreur } from "@/components/admin/Fenetre";
import { ICON_BUTTON } from "@/components/admin/RowMenu";
import { AREA, CARD, INPUT, LABEL, PRIMARY } from "@/components/admin/ui";
import { formatPrice } from "@/lib/utils";

const MENU   = "absolute z-20 top-full mt-1 w-full p-1.5 bg-white rounded-[12px] shadow-xl max-h-72 overflow-y-auto";
const OPTION = "w-full flex items-center gap-3 px-3 py-2.5 rounded-[10px] hover:bg-slate-100 text-left text-sm transition-colors";

interface Result { sent: number; failed: number; total: number; errors?: string[] }

interface Product {
  id:            number;
  nom:           string;
  slug:          string | null;
  reference:     string;
  prix_unitaire: number;
  image_url:     string | null;
}

interface Client {
  id:        number;
  nom:       string;
  telephone: string;
}

const SITE_URL = "https://togolese.tg";

function buildProductBlock(p: Product): string {
  const link = `${SITE_URL}/products/${p.slug ?? p.reference}`;
  return `🛍️ *${p.nom}*\n💰 Prix : ${formatPrice(p.prix_unitaire)}\n🔗 ${link}`;
}

// ─── Client Search ─────────────────────────────────────────────────────────────

function ClientSearch({ selected, onAdd, onRemove, disabled }: {
  selected: Client[];
  onAdd:    (c: Client) => void;
  onRemove: (id: number) => void;
  disabled: boolean;
}) {
  const [query,   setQuery]   = useState("");
  const [results, setResults] = useState<Client[]>([]);
  const [open,    setOpen]    = useState(false);
  const [loading, setLoading] = useState(false);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  const search = useCallback(async (q: string) => {
    if (!q.trim()) { setResults([]); setOpen(false); return; }
    setLoading(true);
    try {
      const res  = await fetch(`/api/admin/boutique-clients?q=${encodeURIComponent(q)}&page=1`, { credentials: "include" });
      const data = await res.json();
      const list: Client[] = (data.data ?? [])
        .filter((c: any) => c.telephone)
        .map((c: any) => ({ id: c.id, nom: c.nom, telephone: c.telephone }))
        .filter((c: Client) => !selected.some(s => s.id === c.id));
      setResults(list);
      setOpen(list.length > 0);
    } catch { /* ignore */ }
    finally { setLoading(false); }
  }, [selected]);

  function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const q = e.target.value;
    setQuery(q);
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => search(q), 300);
  }

  function pick(c: Client) {
    onAdd(c);
    setQuery("");
    setResults([]);
    setOpen(false);
  }

  return (
    <div inert={disabled} className={disabled ? "opacity-40" : ""}>
      <p className={LABEL}>Clients{selected.length > 0 && ` (${selected.length})`}</p>

      {/* Tags */}
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-2">
          {selected.map(c => (
            <span key={c.id} title={c.telephone} className="min-h-9 pl-3 pr-1 inline-flex items-center gap-1 rounded-[8px] bg-emerald-100 text-emerald-800 text-sm font-semibold">
              {c.nom}
              <button type="button" aria-label={`Retirer ${c.nom}`} onClick={() => onRemove(c.id)} className="w-7 h-7 inline-flex items-center justify-center rounded-[6px] hover:bg-emerald-200/70"><X className="w-3.5 h-3.5" /></button>
            </span>
          ))}
        </div>
      )}

      {/* Search input */}
      <div className="relative">
        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 pointer-events-none" />
        <input
          className={`${INPUT} pl-10`}
          aria-label="Rechercher un client" placeholder="Nom, tél."
          value={query}
          onChange={onChange}
          onFocus={() => results.length > 0 && setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
        />
        {loading && <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-600 animate-spin" />}

        {open && results.length > 0 && (
          <div className={MENU}>
            {results.map(c => (
              <button
                key={c.id}
                onMouseDown={() => pick(c)}
                type="button"
                className={`${OPTION} justify-between`}
              >
                <span className="min-w-0 font-semibold text-slate-900 break-words">{c.nom}</span>
                <span className="shrink-0 text-[13px] text-slate-600">{c.telephone}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Product Search ────────────────────────────────────────────────────────────

function ProductSearch({ selected, onAdd, onRemove }: {
  selected: Product[];
  onAdd:    (p: Product) => void;
  onRemove: (id: number) => void;
}) {
  const [query,   setQuery]   = useState("");
  const [results, setResults] = useState<Product[]>([]);
  const [open,    setOpen]    = useState(false);
  const [loading, setLoading] = useState(false);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  const search = useCallback(async (q: string) => {
    if (!q.trim()) { setResults([]); setOpen(false); return; }
    setLoading(true);
    try {
      const res  = await fetch(`/api/admin/products?q=${encodeURIComponent(q)}&limit=8`, { credentials: "include" });
      const data = await res.json();
      const list: Product[] = (data.products ?? data.data ?? []).map((p: any) => ({
        id:            p.id,
        nom:           p.nom,
        slug:          p.slug ?? null,
        reference:     p.reference,
        prix_unitaire: Number(p.prix_unitaire ?? 0),
        image_url:     p.image_url ?? null,
      }));
      setResults(list.filter(p => !selected.some(s => s.id === p.id)));
      setOpen(true);
    } catch { /* ignore */ }
    finally { setLoading(false); }
  }, [selected]);

  function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const q = e.target.value;
    setQuery(q);
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => search(q), 300);
  }

  function pick(p: Product) {
    onAdd(p);
    setQuery("");
    setResults([]);
    setOpen(false);
  }

  return (
    <div>
      <p className={LABEL}>Produit à promouvoir <span className="font-normal text-slate-600">(facultatif)</span></p>

      {selected.length > 0 && (
        <div className="flex items-center gap-3 p-3 bg-slate-100 rounded-[10px]">
          {selected[0].image_url ? (
            <img src={selected[0].image_url} alt="" className="w-12 h-12 rounded-[8px] object-cover shrink-0" />
          ) : (
            <span className="w-12 h-12 rounded-[8px] bg-slate-200 flex items-center justify-center shrink-0"><Package className="w-5 h-5 text-slate-500" /></span>
          )}
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-slate-900 leading-snug break-words">{selected[0].nom}</p>
            <p className="text-[13px] text-slate-600">{formatPrice(selected[0].prix_unitaire)} · {selected[0].image_url ? "photo incluse" : "sans photo, message texte"}</p>
          </div>
          <button type="button" aria-label="Retirer le produit" onClick={() => onRemove(selected[0].id)} className={ICON_BUTTON}><X className="w-4 h-4" /></button>
        </div>
      )}

      {selected.length === 0 && (
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 pointer-events-none" />
          <input
            className={`${INPUT} pl-10`}
            aria-label="Rechercher un produit" placeholder="Rechercher un produit"
            value={query}
            onChange={onChange}
            onFocus={() => results.length > 0 && setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
          />
          {loading && <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-600 animate-spin" />}

          {open && results.length > 0 && (
            <div className={MENU}>
              {results.map(p => (
                <button
                  key={p.id}
                  onMouseDown={() => pick(p)}
                  type="button"
                  className={OPTION}
                >
                  {p.image_url
                    ? <img src={p.image_url} alt="" className="w-8 h-8 rounded-[8px] object-cover shrink-0" />
                    : <div className="w-8 h-8 rounded-[8px] bg-slate-200/70 flex items-center justify-center shrink-0"><Package className="w-4 h-4 text-slate-600" /></div>
                  }
                  <span className="min-w-0 flex-1 font-semibold text-slate-900 leading-snug break-words">{p.nom}</span>
                  <span className="text-xs text-slate-600 shrink-0">{formatPrice(p.prix_unitaire)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Main Component ────────────────────────────────────────────────────────────

export default function CampagneWaManager() {
  const [message,   setMessage]   = useState("");
  const [sendAll,   setSendAll]   = useState(false);
  const [clients,   setClients]   = useState<Client[]>([]);
  const [count,     setCount]     = useState<number | null>(null);
  const [sending,   setSending]   = useState(false);
  const [result,    setResult]    = useState<Result | null>(null);
  const [error,     setError]     = useState("");
  const [confirming, setConfirming] = useState(false);
  const [products,  setProducts]  = useState<Product[]>([]);

  const loadCount = useCallback(async () => {
    setCount(null);
    try {
      if (sendAll) {
        const res  = await fetch("/api/admin/whatsapp-campagne/preview", { credentials: "include" });
        const data = await res.json();
        setCount(data.count ?? 0);
      } else {
        setCount(clients.length);
      }
    } catch { setCount(0); }
  }, [sendAll, clients]);

  useEffect(() => { loadCount(); }, [loadCount]);

  function toggleSendAll(checked: boolean) {
    setSendAll(checked);
    if (checked) setClients([]);
  }

  function addProduct(p: Product) {
    setProducts([p]);
    setMessage(buildProductBlock(p));
  }

  function removeProduct(_id: number) {
    setProducts([]);
    setMessage("");
  }

  function askSend() {
    setError("");
    if (!message.trim()) { setError("Écrivez un message."); return; }
    if (!sendAll && clients.length === 0) { setError("Choisissez au moins un client, ou envoyez à tous."); return; }
    if (!count) { setError("Aucun destinataire avec un numéro de téléphone."); return; }
    setConfirming(true);
  }

  async function send() {
    setConfirming(false);
    setSending(true); setError(""); setResult(null);
    try {
      const image_url  = products[0]?.image_url ?? undefined;
      const client_ids = sendAll ? undefined : clients.map(c => c.id);
      const res = await fetch("/api/admin/whatsapp-campagne/send", {
        method:      "POST",
        credentials: "include",
        headers:     { "Content-Type": "application/json" },
        body:        JSON.stringify({ message, client_ids, image_url }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error ?? "Erreur"); return; }
      setResult(data);
      setMessage("");
      setProducts([]);
      setClients([]);
      setSendAll(false);
    } catch { setError("Impossible d'envoyer."); }
    finally { setSending(false); }
  }

  return (
    <div className="space-y-5 max-w-2xl">
      <PageHeader title="Campagnes WA" />

      <div className={`${CARD} p-4 sm:p-5 space-y-5`}>
        <ClientSearch
          selected={clients}
          onAdd={c => { setClients(prev => [...prev, c]); setSendAll(false); }}
          onRemove={id => setClients(prev => prev.filter(c => c.id !== id))}
          disabled={sendAll}
        />

        <button type="button" role="switch" aria-checked={sendAll} onClick={() => toggleSendAll(!sendAll)} className="w-full min-h-11 flex items-center justify-between gap-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 rounded-[10px]">
          <span className="text-sm font-semibold text-slate-700">
            Envoyer à tous les clients
            {sendAll && count !== null && <span className="font-normal text-slate-600"> ({count} destinataires)</span>}
          </span>
          <span aria-hidden="true" className={`shrink-0 w-11 h-6 p-0.5 rounded-[12px] transition-colors ${sendAll ? "bg-emerald-800" : "bg-slate-400"}`}>
            <span className={`block w-5 h-5 rounded-[10px] bg-white transition-transform ${sendAll ? "translate-x-5" : ""}`} />
          </span>
        </button>

        <ProductSearch selected={products} onAdd={addProduct} onRemove={removeProduct} />

        <label className={LABEL}>
          Message
          <textarea rows={8} placeholder="Votre message" value={message} onChange={e => setMessage(e.target.value)} className={`${AREA} mt-1.5 font-normal`} />
          <span className="block mt-1 text-xs font-normal text-slate-600">{message.length} caractères</span>
        </label>

        {error && <Erreur message={error} />}

        {result && (
          <div role="status" className={`flex items-start gap-3 px-4 py-3 rounded-[10px] text-sm ${result.failed === 0 ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
            <CheckCircle2 className="w-5 h-5 shrink-0" />
            <div className="min-w-0 space-y-1">
              <p className="font-bold">Campagne terminée</p>
              <p>{result.sent} envoyé(s) · {result.failed} échec(s) · {result.total} au total</p>
              {result.errors?.map((e, i) => <p key={i} className="text-xs break-words">{e}</p>)}
            </div>
          </div>
        )}

        <button type="button" onClick={askSend} disabled={sending} className={`${PRIMARY} w-full`}>
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          {sending ? `Envoi en cours… (environ ${Math.ceil((count ?? 0) * 0.6)} s)` : "Envoyer la campagne"}
        </button>
      </div>

      {confirming && (
        <Confirmation title="Envoyer cette campagne ?" message={`Le message partira par WhatsApp à ${count} client${(count ?? 0) > 1 ? "s" : ""}. Un envoi ne peut pas être annulé.`}
          actionLabel="Envoyer" onConfirm={async () => { send(); return null; }} onClose={() => setConfirming(false)} />
      )}
    </div>
  );
}
