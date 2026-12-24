"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, ChevronLeft, Loader2, PenLine, Printer, ScanLine } from "lucide-react";
import type { BoutiqueStockItem, Devis } from "@/lib/admin-db";
import { formatPrice } from "@/lib/utils";
import { trouverProduit } from "@/lib/vente-brouillon";
import ArticlesProforma, { montantLigne, type ArticleProforma } from "@/components/admin/ArticlesProforma";
import ChampClient from "@/components/admin/ChampClient";
import EcheancePicker, { dateInDays } from "@/components/admin/EcheancePicker";
import ProformaDocPrint from "@/components/admin/ProformaDocPrint";
import RechercheProduit, { useStockBoutique } from "@/components/admin/RechercheProduit";
import type { ScanResult } from "@/components/admin/ScanProduits";
import { AREA, CARD, INPUT, LABEL, SECONDARY } from "@/components/admin/ui";

// The camera reader is only loaded by those who scan
const ScanProduits = dynamic(() => import("@/components/admin/ScanProduits"), { ssr: false });

const LISTE = "/admin/proforma";

const FORM_VIDE = { clientNom: "", clientTel: "", remise: "", valideJusqu: "", note: "" };
type Form = typeof FORM_VIDE;

function validite(date: string): string {
  if (!date) return "sans date limite";
  const jours = Math.round((Date.parse(date) - Date.parse(dateInDays(0))) / 86_400_000);
  return jours <= 0 ? "valable aujourd'hui" : `valable ${jours} jour${jours > 1 ? "s" : ""}`;
}

/** Same layout as a new sale. An offer takes nothing out of the stock and brings no money in. */
export default function NouveauProforma() {
  const router = useRouter();
  const [form,     setForm]     = useState<Form>(FORM_VIDE);
  const [items,    setItems]    = useState<ArticleProforma[]>([]);
  const [saving,   setSaving]   = useState(false);
  const [error,    setError]    = useState("");
  const [scanning, setScanning] = useState(false);
  const [printDoc, setPrintDoc] = useState<Devis | null>(null);
  const submittingRef = useRef(false); // set at once, unlike `saving`

  const { stock, state, load } = useStockBoutique({ epuises: true });

  function update(patch: Partial<Form>) { setForm(f => ({ ...f, ...patch })); setError(""); }
  function changeItems(next: ArticleProforma[]) { setItems(next); setError(""); }

  // Set here: the page may be rendered on another day than it is used
  useEffect(() => setForm(f => ({ ...f, valideJusqu: dateInDays(30) })), []);

  /* ── Products ── */
  function addProduct(p: BoutiqueStockItem) {
    setItems(prev => {
      const same = prev.find(i => i.produit_id === p.produit_id && i.variant_id === p.variant_id);
      if (same) return prev.map(i => i === same ? { ...i, qty: i.qty + 1 } : i);
      return [...prev, {
        key: crypto.randomUUID(), produit_id: p.produit_id, variant_id: p.variant_id, nom: p.nom, reference: p.reference,
        qty: 1, prix: String(p.prix_unitaire), stock: p.externe ? null : p.quantite,
      }];
    });
    setError("");
  }

  function addHorsStock(nom = "") {
    setItems(prev => [...prev, { key: crypto.randomUUID(), produit_id: 0, nom, reference: "", qty: 1, prix: "", stock: null }]);
    setError("");
  }

  function scanned(code: string): ScanResult {
    const p = trouverProduit(stock, code);
    if (!p) return { ok: false, titre: "Produit introuvable", detail: "Étiquette inconnue." };
    addProduct(p);
    return { ok: true, titre: `${p.nom} ajouté`, detail: formatPrice(p.prix_unitaire) };
  }

  /* ── Totals: shown here, worked out again by the server ── */
  const sousTotal = items.reduce((s, i) => s + montantLigne(i), 0);
  const remise    = Math.max(0, Number(form.remise) || 0);
  const total     = Math.max(0, sousTotal - remise);
  const articles  = items.reduce((s, i) => s + i.qty, 0);

  function findProblem(): string | null {
    if (items.length === 0) return "Ajoutez au moins un article.";
    if (items.some(i => !i.nom.trim())) return "Donnez un nom à chaque produit hors stock.";
    const sansPrix = items.find(i => !(Number(i.prix) > 0));
    if (sansPrix) return `Saisissez le prix de « ${sansPrix.nom.trim()} ».`;
    if (remise > sousTotal) return "La remise dépasse le total du proforma.";
    if (!form.clientNom.trim()) return "Saisissez le nom du client.";
    return null;
  }

  async function submit(print: boolean) {
    if (submittingRef.current) return;
    const problem = findProblem();
    if (problem) { setError(problem); return; }
    submittingRef.current = true;
    setSaving(true); setError("");
    const res = await fetch("/api/admin/ventes/devis", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_nom: form.clientNom, client_tel: form.clientTel, remise, valide_jusqu: form.valideJusqu || undefined, note: form.note,
        items: items.map(i => ({ produit_id: i.produit_id, variant_id: i.variant_id, nom: i.nom, reference: i.reference, qty: i.qty, prix: Number(i.prix) })),
      }),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (!res?.ok) {
      setError(res ? data?.error ?? "Erreur serveur, réessayez." : "Pas de connexion. Vérifiez la liste des proformas avant de réessayer.");
      submittingRef.current = false;
      setSaving(false);
      return;
    }
    // Saved from here on: whatever happens next, the form must not be sent again
    const saved: Devis | null = print
      ? await fetch(`/api/admin/ventes/devis/${data.id}`).then(r => (r.ok ? r.json() : null)).catch(() => null)
      : null;
    if (saved) setPrintDoc(saved); else router.push(LISTE);
  }

  const errorMessage = error && (
    <p role="alert" className="flex items-center gap-2 px-3 py-2.5 bg-red-100 rounded-[10px] text-red-800 text-sm">
      <AlertTriangle className="w-4 h-4 shrink-0" /> {error}
    </p>
  );
  const buttons = (
    <>
      <button type="button" onClick={() => submit(true)} disabled={saving}
        className="w-full h-11 max-lg:h-12 flex items-center justify-center gap-2 rounded-[10px] bg-emerald-800 text-white text-sm font-semibold hover:bg-emerald-900 disabled:opacity-60 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2">
        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />} Créer et imprimer
      </button>
      <button type="button" onClick={() => submit(false)} disabled={saving}
        className="w-full h-11 flex items-center justify-center gap-2 rounded-[10px] text-emerald-800 text-sm font-semibold hover:bg-emerald-100 disabled:opacity-60 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
        <Check className="w-4 h-4" /> Créer seulement
      </button>
    </>
  );

  return (
    <div className="max-w-6xl max-lg:pb-52">
      {/* data-page-header hides the menu row of AdminShell, as on the sales page */}
      <div data-page-header className="flex items-center gap-3">
        <Link href={LISTE} aria-label="Retour aux proformas" title="Retour aux proformas" className={`${SECONDARY} w-11 !px-0 shrink-0`}>
          <ChevronLeft className="w-5 h-5" />
        </Link>
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-slate-900 leading-tight">Nouveau proforma</h1>
          <p className="text-[13px] text-slate-600">Une offre : le stock et la caisse ne bougent pas</p>
        </div>
      </div>

      <div className="mt-3 sm:mt-5 grid gap-2.5 lg:gap-3 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_360px] items-start">

        {/* ── Products offered ── */}
        <section className={`${CARD} min-w-0 p-4 sm:p-5`}>
          <h2 className="max-sm:sr-only mb-3 font-bold text-slate-900">Articles</h2>
          <div className="flex gap-2">
            <div className="flex-1 min-w-0"><RechercheProduit stock={stock} state={state} onRetry={load} onChoose={addProduct} onHorsStock={addHorsStock} /></div>
            <button type="button" onClick={() => setScanning(true)} disabled={stock.length === 0} aria-label="Scanner" title="Scanner une étiquette" className={`${SECONDARY} shrink-0 max-sm:w-11 max-sm:!px-0`}>
              <ScanLine className="w-4 h-4" /> <span className="max-sm:hidden">Scanner</span>
            </button>
          </div>
          <button type="button" onClick={() => addHorsStock()}
            className="mt-2 w-full h-11 flex items-center justify-center gap-2 rounded-[10px] border border-dashed border-emerald-600/60 text-emerald-800 text-sm font-semibold hover:bg-emerald-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
            <PenLine className="w-4 h-4" /> Produit hors stock
          </button>

          {items.length === 0
            ? <p className="py-8 text-center text-sm text-slate-600">Aucun article pour l&apos;instant.</p>
            : <div className="mt-1"><ArticlesProforma items={items} onChange={changeItems} /></div>}

          <div className="pt-4 border-t border-slate-200">
            <div className="sm:ml-auto sm:max-w-[300px] space-y-2.5 text-sm">
              <p className="flex justify-between gap-3">
                <span className="text-slate-600">Sous-total</span>
                <span className="font-semibold text-slate-900 tabular-nums">{formatPrice(sousTotal)}</span>
              </p>
              <label className="flex items-center justify-between gap-3">
                <span className="text-slate-600">Remise (FCFA)</span>
                <input type="number" inputMode="numeric" min={0} max={sousTotal} placeholder="0" value={form.remise}
                  onChange={e => update({ remise: e.target.value })} className={`${INPUT} !w-32 text-right font-semibold tabular-nums`} />
              </label>
            </div>
          </div>
        </section>

        <div className="grid gap-2.5 lg:gap-3 min-w-0">

          {/* ── Total, on computers. Light, where the total of a sale is dark: nothing is cashed ── */}
          <section aria-label="Total" className="max-lg:hidden rounded-[12px] p-5 bg-emerald-50 ring-[1.5px] ring-inset ring-emerald-800 text-emerald-800 text-sm">
            <p>Total de l&apos;offre</p>
            <p className={`mt-0.5 font-bold leading-tight tabular-nums ${total >= 1e6 ? "text-2xl" : "text-[32px]"}`}>{formatPrice(total)}</p>
            <p className="mt-1">{articles} article{articles > 1 ? "s" : ""}, {validite(form.valideJusqu)}</p>
            <div className="mt-4 space-y-1.5">{errorMessage}{buttons}</div>
          </section>

          <section className={`${CARD} min-w-0 p-4 sm:p-5 space-y-4`}>
            <ChampClient id="proforma-client" value={form.clientNom} onType={clientNom => update({ clientNom })}
              onChoose={c => update({ clientNom: c.nom, clientTel: c.telephone ?? "" })} />
            <div>
              <label htmlFor="proforma-tel" className={LABEL}>Numéro WhatsApp</label>
              <input id="proforma-tel" type="tel" maxLength={50} placeholder="Facultatif" value={form.clientTel} onChange={e => update({ clientTel: e.target.value })} className={INPUT} />
            </div>
            <div>
              <p className={LABEL}>Offre valable</p>
              <EcheancePicker label="Valable jusqu'au" value={form.valideJusqu} onChange={valideJusqu => update({ valideJusqu })} />
            </div>
            <div>
              <label htmlFor="proforma-note" className={LABEL}>Note</label>
              <textarea id="proforma-note" rows={2} maxLength={2000} placeholder="Facultatif, imprimée sur le proforma" value={form.note} onChange={e => update({ note: e.target.value })} className={`${AREA} block`} />
            </div>
          </section>
        </div>
      </div>

      {/* ── Total, always at hand on phones ── */}
      <div className="lg:hidden fixed inset-x-0 bottom-0 z-20 px-4 pt-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] space-y-1.5 bg-white border-t-2 border-emerald-800 shadow-[0_-4px_16px_rgba(15,23,42,0.08)]">
        {errorMessage}
        <p className="flex items-center justify-between text-sm text-slate-600">
          Total de l&apos;offre <span className="text-xl font-bold text-emerald-800 tabular-nums">{formatPrice(total)}</span>
        </p>
        {buttons}
      </div>

      {scanning && <ScanProduits articles={articles} onCode={scanned} onClose={() => setScanning(false)} />}
      {printDoc && <ProformaDocPrint devis={printDoc} onClose={() => router.push(LISTE)} />}
    </div>
  );
}
