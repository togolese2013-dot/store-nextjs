"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { AlertTriangle, Check, ChevronLeft, Loader2, MapPin, PauseCircle, ScanLine, Truck, UserCheck } from "lucide-react";
import type { BoutiqueStockItem } from "@/lib/admin-db";
import { formatPoints, pointsGagnes, valeurPoints } from "@/lib/clients-regles";
import { formatPrice } from "@/lib/utils";
import {
  actualiser, ajouterArticle, articleKey, calculer, FORM_VIDE, hasFullPhone, lignesVente, retirerDuStock, samePhone, stockDepasse, trouverProduit, type Brouillon, type VenteArticle, type VenteForm,
} from "@/lib/vente-brouillon";
import { preparerPage } from "@/lib/page-hors-ligne";
import { garderVente, lireVentes, posterVente, retirerVente, suivreEnvois } from "@/lib/ventes-hors-ligne";
import { depassePlafond, numeroProvisoire, prixVente } from "@/lib/ventes-regles";
import AccessoiresProposes from "@/components/admin/AccessoiresProposes";
import ArticlesVente from "@/components/admin/ArticlesVente";
import ChampClient, { type ClientConnu } from "@/components/admin/ChampClient";
import { dateInDays } from "@/components/admin/EcheancePicker";
import FavorisVente, { FAVORIS_MAX } from "@/components/admin/FavorisVente";
import { Flash } from "@/components/admin/Fenetre";
import RechercheProduit from "@/components/admin/RechercheProduit";
import { useCatalogueVente } from "@/components/admin/useCatalogueVente";
import type { ScanResult } from "@/components/admin/ScanProduits";
import { CARD, COMPACT, INPUT, LABEL, SECONDARY } from "@/components/admin/ui";
import { useAdminSSE } from "@/components/admin/useAdminSSE";
import VenteEnregistree, { type VenteFaite } from "@/components/admin/VenteEnregistree";
import VenteCoupon from "@/components/admin/VenteCoupon";
import VentePoints from "@/components/admin/VentePoints";
import VentePaiement from "@/components/admin/VentePaiement";
import VenteRemise, { accordValable, type DemandeEnCours } from "@/components/admin/VenteRemise";
import VentesEnAttente, { type VenteEnAttente } from "@/components/admin/VentesEnAttente";

// The camera reader is only loaded by those who scan
const ScanProduits = dynamic(() => import("@/components/admin/ScanProduits"), { ssr: false });

interface Dette  { montant: number; factures: number; jours_retard: number; depuis: string | null }

/** Hidden on every screen, at the shop's request. Set to true to bring the product cards back. */
const SHOW_FAVORIS: boolean = false;
/** Hidden too. A sale put on hold with a delivery still shows it, so that none is created unseen. */
const SHOW_LIVRAISON: boolean = false;
/** Putting a sale on hold, and the list of held sales: hidden too, the shop does not use them. */
const SHOW_ATTENTE: boolean = false;
// 16px text on phones: iPhones zoom in on smaller fields
const FIELD = INPUT.replace("h-11 ", "");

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

interface Props {
  /** Account of the seller, "staff_3": tells whose sales are kept on this device */
  vendeur:     string;
  admin:       boolean;
  /** Proforma to turn into a sale */
  proforma?:   { reference: string; brouillon: Brouillon; avis: string[] } | null;
  /** Key of a sale made offline, to correct */
  horsLigne?:  string | null;
}

export default function NouvelleVente({ vendeur, admin, proforma = null, horsLigne = null }: Props) {
  const [form,    setForm]    = useState<VenteForm>(FORM_VIDE);
  const [items,   setItems]   = useState<VenteArticle[]>([]);
  const [devisId, setDevisId] = useState<number | null>(null);
  const [attenteId, setAttenteId] = useState<number | null>(null); // held sale being resumed
  const [demande, setDemande] = useState<DemandeEnCours | null>(null);
  const [codeCoupon, setCodeCoupon] = useState(""); // as typed; form.coupon once it is applied
  const [avis,    setAvis]    = useState<string[]>([]);
  const [saving,  setSaving]  = useState(false);
  const [error,   setError]   = useState("");
  const [flash,   setFlash]   = useState("");
  const [done,    setDone]    = useState<VenteFaite | null>(null);
  const [scanning, setScanning] = useState(false);
  const submittingRef = useRef(false); // set at once, unlike `saving`: a sale must never be saved twice
  const cle = useRef("");              // same key until the sale is saved: the server saves it once
  const venduLe = useRef<string | null>(null); // sale made offline, being corrected: its real date
  useEffect(() => { preparerPage().catch(err => console.warn("[hors ligne] page not kept", err)); }, []);

  const update = useCallback((patch: Partial<VenteForm>) => {
    setForm(f => ({ ...f, ...patch }));
    setError("");
  }, []);

  function changeItems(next: VenteArticle[]) { setItems(next); setError(""); }

  /* ── Products and packs of the shop ── */
  const { stock, setStock, catalogue, accessoires, state: stockState, stockDu, load: loadStock } = useCatalogueVente();
  const [favorisIds, setFavorisIds] = useState<string[]>([]);
  useEffect(() => {
    if (!SHOW_FAVORIS) return;
    fetch("/api/admin/ventes/favoris")
      .then(res => (res.ok ? res.json() : null))
      .then(data => setFavorisIds((data?.items ?? []).map((f: { produit_id: number; variant_id: number | null }) => articleKey({ produit_id: f.produit_id, variant_id: f.variant_id ?? undefined }))))
      .catch(() => { /* shortcuts only */ });
  }, []);
  const favoris = useMemo(
    () => favorisIds.flatMap(id => stock.find(p => articleKey(p) === id && p.quantite > 0) ?? []).slice(0, FAVORIS_MAX), [favorisIds, stock]
  );

  function addProduct(p: BoutiqueStockItem) {
    setItems(prev => ajouterArticle(prev, p));
    setError("");
  }

  function scanned(code: string): ScanResult {
    const p = trouverProduit(catalogue, code);
    if (!p) return { ok: false, titre: "Produit introuvable", detail: "Étiquette inconnue ou produit épuisé." };
    const inCart = items.find(i => articleKey(i) === articleKey(p))?.qty ?? 0;
    if (inCart >= p.quantite) return { ok: false, titre: p.nom, detail: `Tout le stock est déjà dans la vente (${p.quantite}).` };
    addProduct(p);
    return { ok: true, titre: `${p.nom} ajouté`, detail: `${formatPrice(prixVente(p))}${p.externe ? "" : `, ${p.quantite} en stock`}` };
  }

  /* ── Start, or resume a sale ── */
  const [phoneMissing, setPhoneMissing] = useState(false); // saved client without a usable number

  const reset = useCallback(() => {
    cle.current = crypto.randomUUID();
    venduLe.current = null;
    submittingRef.current = false;
    // The due date is not in FORM_VIDE: the page may be rendered on another day than the sale
    setForm({ ...FORM_VIDE, dateEcheance: dateInDays(15) });
    setItems([]); setDevisId(null); setAttenteId(null); setDemande(null); setCodeCoupon(""); setAvis([]);
    setPhoneMissing(false); setSaving(false); setError(""); setDone(null);
  }, []);
  useEffect(reset, [reset]);
  // The internet is back while the end screen is still open: the sale now has its number and its receipt
  useEffect(() => suivreEnvois(sent => {
    if (sent.cle === cle.current) setDone(d => (d && d.id === null ? { ...d, id: sent.id, reference: sent.reference } : d));
  }), []);

  function reprendre(b: Brouillon, avisDebut: string[] = []) {
    reset();
    const next = { ...FORM_VIDE, ...b.form };
    const { items: fresh, avis: changes } = actualiser(b, catalogue);
    setForm({ ...next, dateEcheance: next.dateEcheance || dateInDays(15) });
    setCodeCoupon(next.coupon?.code ?? "");
    setItems(fresh); setDevisId(b.devis_id); setAvis([...avisDebut, ...changes]);
    setPhoneMissing(!next.nouveauClient && next.clientNom !== "" && !hasFullPhone(next.clientTel));
  }

  // Proforma or refused sale named in the address, once the stock is known
  const started = useRef(false);
  useEffect(() => {
    if (stockState !== "ready" || started.current) return;
    started.current = true;
    if (proforma) reprendre(proforma.brouillon, proforma.avis);
    // Read from the address too: the page kept for offline use was not made for this sale
    const cleGardee = horsLigne ?? new URLSearchParams(window.location.search).get("hors_ligne");
    const gardee = cleGardee && lireVentes().find(v => v.payload.cle === cleGardee && v.vendeur === vendeur);
    if (gardee) {
      reprendre(gardee.brouillon, gardee.erreur ? [`Vente refusée : ${gardee.erreur}`] : []);
      venduLe.current = gardee.date;
      cle.current = gardee.payload.cle; // saved under the same key, it leaves the list of this device
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stockState]);

  /* ── Held sales ── */
  const [attente,     setAttente]     = useState<VenteEnAttente[]>([]);
  const [showAttente, setShowAttente] = useState(false);
  const loadAttente = useCallback(() => {
    if (!SHOW_ATTENTE) return;
    fetch("/api/admin/ventes/attente")
      .then(res => (res.ok ? res.json() : null))
      .then(data => { if (data) setAttente(data.items); })
      .catch(() => { /* the count is informative */ });
  }, []);
  useEffect(loadAttente, [loadAttente]);
  const { subscribe } = useAdminSSE();
  useEffect(() => subscribe(e => { if (e.type === "vente") loadAttente(); }), [subscribe, loadAttente]);

  async function mettreEnAttente() {
    if (items.length === 0) { setError("Ajoutez au moins un article avant de mettre en attente."); return; }
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSaving(true); setError("");
    const res = await fetch("/api/admin/ventes/attente", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: attenteId, client_nom: form.clientNom, articles: vente.articles, total: vente.total, contenu: { form, items, devis_id: devisId } }),
    }).catch(() => null);
    submittingRef.current = false;
    setSaving(false);
    if (!res?.ok) {
      setError(res ? (await res.json().catch(() => ({}))).error ?? "Erreur serveur." : "Pas de connexion : la vente n'a pas été mise en attente.");
      return;
    }
    reset(); loadAttente();
    setFlash("Vente mise en attente ✓"); setTimeout(() => setFlash(""), 3500);
  }

  /* ── Client ── */
  function handleClientName(nom: string) {
    update({ clientNom: nom, clientTel: "", nouveauClient: nom.trim().length >= 2, points: "" });
    setPhoneMissing(false);
  }

  function selectClient(c: ClientConnu) {
    update({ clientNom: c.nom, clientTel: c.telephone ?? "", nouveauClient: false, points: samePhone(c.telephone, form.clientTel) ? form.points : "" });
    setPhoneMissing(!hasFullPhone(c.telephone));
  }

  /* ── Typed number that already belongs to a saved client ── */
  const saisieNumero = form.nouveauClient || phoneMissing;
  const [connu, setConnu] = useState<ClientConnu | null>(null);
  useEffect(() => {
    setConnu(null);
    if (!saisieNumero || !hasFullPhone(form.clientTel)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/admin/boutique-clients?q=${encodeURIComponent(form.clientTel.trim())}&page=1`, { signal: controller.signal })
        .then(res => (res.ok ? res.json() : null))
        .then(data => setConnu((data?.data ?? []).find((c: ClientConnu) => samePhone(c.telephone, form.clientTel)) ?? null))
        .catch(() => { /* informative: the server never saves the same number twice */ });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [saisieNumero, form.clientTel]);
  const memeNom = !!connu && connu.nom.trim().toUpperCase() === form.clientNom.trim().toUpperCase();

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

  /* ── Points of the client ── */
  const [solde, setSolde] = useState<number | null>(null); // null: not known
  useEffect(() => {
    setSolde(null);
    if (!hasFullPhone(form.clientTel)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/admin/fidelite/client?tel=${encodeURIComponent(form.clientTel)}`, { signal: controller.signal })
        .then(res => (res.ok ? res.json() : null))
        .then(d => { if (d) setSolde(d.points); })
        .catch(() => { /* offline: the points are not proposed */ });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [form.clientTel]);

  /* ── Totals ── */
  const vente = calculer({ form, items }, solde);
  const gain  = pointsGagnes(vente.total);
  const { total, remise, articles } = vente;
  const remiseTropForte = !admin && depassePlafond(vente.reduction, vente.catalogue);
  const accord = accordValable(demande, vente.reduction, vente.catalogue) ? demande : null;

  function findError(): string {
    if (items.length === 0) return "Ajoutez au moins un article.";
    const manque = stockDepasse(items, stock);
    if (manque) return manque;
    if (remise > vente.sousTotal) return "La remise dépasse le sous-total.";
    // A code left in the field would be forgotten: the client expects it
    if (codeCoupon.trim() && codeCoupon.trim() !== form.coupon?.code) return "Appliquez le code coupon, ou effacez-le.";
    if (vente.refusCoupon) return `${vente.refusCoupon} Retirez le coupon.`;
    if (vente.refusPoints) return vente.points > 0 && solde === null ? "Le solde de points n'a pas pu être vérifié. Retirez les points." : vente.refusPoints;
    if (!form.clientNom.trim()) return "Le nom du client est requis.";
    if (!hasFullPhone(form.clientTel)) return "Le numéro WhatsApp du client est obligatoire (8 chiffres minimum).";
    if (form.statutPaiement !== "non_paye" && total > 0 && (form.paiements.length > 1 || form.statutPaiement === "acompte")
        && form.paiements.some(p => !(Number(p.montant) > 0))) {
      return form.paiements.length > 1 ? "Saisissez le montant de chaque moyen de paiement." : "Saisissez le montant de l'acompte.";
    }
    if (form.statutPaiement === "acompte" && vente.paye >= total) return "L'acompte doit être inférieur au total. Sinon, choisissez « Payé ».";
    if (form.statutPaiement === "paye_total" && Math.abs(vente.reste) > 0.01) {
      return vente.reste > 0 ? `Il reste ${formatPrice(vente.reste)} à répartir.` : `Les paiements dépassent le total de ${formatPrice(-vente.reste)}.`;
    }
    if (vente.credit && !form.dateEcheance) return "Choisissez une date d'échéance.";
    if (remiseTropForte && !accord) return "La remise dépasse le plafond : demandez l'accord d'un responsable.";
    return "";
  }

  function finish(id: number | null, reference: string) {
    if (id !== null) retirerVente(cle.current); // a sale made offline, corrected here
    const lignes = lignesVente(items);
    setDone({
      id, reference, date: venduLe.current ?? new Date().toISOString(), client_nom: form.clientNom.trim(), client_tel: form.clientTel, adresse: form.avecLivraison ? form.adresseLivraison : "",
      items: lignes, articles: lignes, sousTotal: vente.sousTotal, remise, coupon: form.coupon && { code: form.coupon.code, montant: vente.coupon }, points: vente.points > 0 ? { nombre: vente.points, montant: vente.pointsMontant } : null, total, paye: vente.paye, paiements: vente.paiements,
      date_echeance: vente.credit ? form.dateEcheance : null,
    });
    setSaving(false);
    window.scrollTo({ top: 0 });
  }

  /** Why this sale cannot wait for the internet, or "" when it can. */
  function refusHorsLigne(): string {
    if (vente.credit)    return "Une vente à crédit a besoin d'internet.";
    if (remiseTropForte) return "Une remise au-dessus du plafond a besoin d'internet.";
    if (form.coupon)     return "Un coupon a besoin d'internet.";
    if (vente.points > 0) return "Les points ont besoin d'internet.";
    if (devisId)         return "Un proforma ne peut être vendu qu'avec internet.";
    if (attenteId)       return "Une vente reprise d'une mise en attente a besoin d'internet.";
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
      cle:               cle.current,
      client_nom:        form.clientNom.trim(),
      client_tel:        form.clientTel,
      avec_livraison:    livraison,
      adresse_livraison: (livraison && form.adresseLivraison) || undefined,
      contact_livraison: (livraison && form.contactLivraison) || undefined,
      lien_localisation: (livraison && form.lienLocalisation) || undefined,
      paiements:         vente.paiements,
      mode_paiement:     form.paiements[0].mode,
      date_echeance:     vente.credit ? form.dateEcheance : undefined,
      remise,
      coupon_code:       form.coupon?.code,
      points:            vente.points || undefined,
      total,
      note:              form.note || undefined,
      demande_id:        remiseTropForte ? accord?.id : undefined,
      devis_id:          devisId ?? undefined,
      attente_id:        attenteId ?? undefined,
      vendu_le:          venduLe.current ?? undefined,
      items: items.filter(i => !i.pack).map(i => ({ produit_id: i.produit_id, variant_id: i.variant_id, qty: i.qty, prix: i.prix })),
      packs: items.flatMap(i => i.pack ? [{
        pack_id: i.pack.id, qty: i.qty, prix: i.prix, composants: i.pack.composants.map(({ produit_id, variant_id, qty }) => ({ produit_id, variant_id, qty })),
      }] : []),
    };

    let failure = "";
    const res = await posterVente(payload);
    if (res?.ok) {
      const saved = await res.json().catch(() => ({}));
      finish(saved.id ?? null, saved.reference ?? "");
      return;
    }
    if (res) {
      failure = (await res.json().catch(() => ({}))).error ?? "Erreur serveur.";
      if (res.status === 409) {
        // Stock or prices have changed meanwhile: show today's
        const fresh = await loadStock();
        if (fresh) {
          const updated = actualiser({ form, items, devis_id: devisId }, fresh);
          setItems(updated.items); setAvis(updated.avis);
        }
      }
    } else {
      failure = refusHorsLigne();
      // The answer was lost, not necessarily the sale: the key prevents a second one
      if (failure) failure = `Pas de connexion. ${failure} Réessayez : la vente ne sera pas enregistrée deux fois.`;
      else {
        try {
          garderVente({ vendeur, payload: { ...payload, note: form.note }, brouillon: { form, items, devis_id: null }, date: venduLe.current ?? new Date().toISOString(), erreur: null });
          setStock(retirerDuStock(stock, items));
          finish(null, numeroProvisoire(cle.current));
          return;
        } catch {
          failure = "Pas de connexion, et cet appareil ne peut pas garder la vente. Notez-la sur papier.";
        }
      }
    }
    submittingRef.current = false;
    setSaving(false);
    setError(failure);
  }

  function nextSale() {
    reset();
    loadStock(); loadAttente();
  }

  const errorMessage = error && (
    <p role="alert" className="flex items-center gap-2 px-3 py-2.5 bg-red-100 rounded-[10px] text-red-800 text-sm">
      <AlertTriangle className="w-4 h-4 shrink-0" /> {error}
    </p>
  );
  const saveLabel = <>{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Enregistrer la vente</>;
  const blocked   = saving || (remiseTropForte && !accord);

  if (done) return <VenteEnregistree vente={done} onNext={nextSale} />;

  return (
    <div className="max-w-6xl max-lg:pb-36">
      <Flash message={flash} />

      {/* data-page-header hides the menu row of AdminShell, as on the sales page */}
      <div data-page-header className="flex flex-wrap items-center gap-3">
        <Link href="/admin/ventes" aria-label="Retour aux ventes" title="Retour aux ventes" className={`${SECONDARY} w-11 !px-0 shrink-0`}>
          <ChevronLeft className="w-5 h-5" />
        </Link>
        <div className="flex-1 min-w-0">
          <h1 className="text-xl font-bold text-slate-900 leading-tight">Nouvelle vente</h1>
          {proforma && devisId && <p className="text-[13px] text-slate-600">Depuis le proforma {proforma.reference}</p>}
        </div>
        {SHOW_ATTENTE && (
          <div className="flex gap-2 max-sm:w-full">
            <button type="button" onClick={() => { loadAttente(); setShowAttente(true); }} className={`${SECONDARY} shrink-0 whitespace-nowrap`}>En attente ({attente.length})</button>
            <button type="button" onClick={mettreEnAttente} disabled={saving} className={`${SECONDARY} whitespace-nowrap max-sm:flex-1`}><PauseCircle className="w-4 h-4" /> Mettre en attente</button>
          </div>
        )}
      </div>

      <div className={`${COMPACT} mt-3 sm:mt-5 grid gap-2.5 lg:gap-3 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_360px] items-start`}>

        {/* ── Products sold ── */}
        <section className={`${CARD} min-w-0 p-4 sm:p-5`}>
          <h2 className="max-sm:sr-only mb-3 text-[14px] font-bold text-slate-900">Articles</h2>
          <div className="flex gap-2">
            <div className="flex-1 min-w-0"><RechercheProduit stock={catalogue} state={stockState} onRetry={loadStock} onChoose={addProduct} /></div>
            <button type="button" onClick={() => setScanning(true)} disabled={stock.length === 0} aria-label="Scanner" title="Scanner une étiquette" className={`${SECONDARY} shrink-0 max-sm:w-11 max-sm:!px-0`}>
              <ScanLine className="w-4 h-4" /> <span className="max-sm:hidden">Scanner</span>
            </button>
          </div>

          {stockDu && (
            <p role="status" className="mt-2 text-[13px] font-semibold text-amber-800">
              Stock du {new Date(stockDu).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" })} à {new Date(stockDu).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}
            </p>
          )}

          {SHOW_FAVORIS && <FavorisVente produits={favoris} items={items} onChoose={addProduct} />}

          {avis.length > 0 && (
            <ul role="status" className="mt-4 px-3 py-2.5 rounded-[10px] bg-amber-100 text-amber-800 text-sm space-y-1">
              {avis.map((a, i) => <li key={i}>{a}</li>)}
            </ul>
          )}

          {items.length === 0
            ? <p className="py-8 text-center text-sm text-slate-600">Aucun article pour l&apos;instant.</p>
            : <div className="mt-1"><ArticlesVente items={items} onChange={changeItems} /></div>}
          <AccessoiresProposes items={items} stock={stock} accessoires={accessoires} onChoose={addProduct} />

          <div className="pt-4 border-t border-slate-200">
            <div className="sm:ml-auto sm:max-w-[300px] space-y-2.5 text-sm">
              <p className="flex justify-between gap-3">
                <span className="text-slate-600">Sous-total</span>
                <span className="font-semibold text-slate-900 tabular-nums">{formatPrice(vente.sousTotal)}</span>
              </p>
              <label className="flex items-center justify-between gap-3">
                <span className="text-slate-600">Remise (FCFA)</span>
                <input type="number" inputMode="numeric" min={0} max={vente.sousTotal} placeholder="0" value={form.remise}
                  onChange={e => update({ remise: e.target.value })}
                  className={`${FIELD} !w-32 h-10 text-right font-semibold tabular-nums`} />
              </label>
              <VenteCoupon code={codeCoupon} coupon={form.coupon} montant={vente.coupon} refus={vente.refusCoupon}
                onCode={code => { setCodeCoupon(code); setError(""); }} onCoupon={coupon => update({ coupon })} />
              {solde !== null && (solde > 0 || vente.points > 0) && (
                <VentePoints value={form.points} solde={solde} montant={vente.avantPoints} refus={vente.refusPoints} onChange={points => update({ points })} />
              )}
            </div>
            {remiseTropForte && items.length > 0 && (
              <div className="mt-3">
                <VenteRemise client={form.clientNom} reduction={vente.reduction} catalogue={vente.catalogue} motif={form.motifRemise} demande={demande}
                  onMotif={motifRemise => update({ motifRemise })} onDemande={setDemande} />
              </div>
            )}
          </div>
        </section>

        <div className="grid gap-2.5 lg:gap-3 min-w-0">

          {/* ── Total, on computers (at the bottom of the screen on phones) ── */}
          <section aria-label="Total" className="max-lg:hidden rounded-[12px] p-5 bg-emerald-800 text-white text-sm">
            <p className="text-emerald-100">{vente.credit ? "Total de la vente" : "Total à encaisser"}</p>
            <p className={`mt-0.5 font-bold leading-tight tabular-nums ${total >= 1e6 ? "text-2xl" : "text-3xl"}`}>{formatPrice(total)}</p>
            <p className="mt-1 text-emerald-100">
              {articles} article{articles > 1 ? "s" : ""}{vente.economie > 0 && `, ${formatPrice(vente.economie)} économisés`}
            </p>
            {gain > 0 && <p className="text-emerald-100">{vente.credit ? `Une fois payée : ${formatPoints(gain)} pour le client` : `Le client gagnera ${formatPoints(gain)}`}</p>}
            <div className="mt-4 space-y-3">
              {errorMessage}
              <button type="button" onClick={submit} disabled={blocked}
                className="w-full h-11 flex items-center justify-center gap-2 rounded-[10px] bg-white text-emerald-800 text-[14px] font-semibold hover:bg-emerald-50 disabled:opacity-60 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-emerald-800">
                {saveLabel}
              </button>
            </div>
          </section>

          <section className={`${CARD} min-w-0 p-4 sm:p-5 space-y-4`}>

            {/* Client */}
            <div>
              <ChampClient id="vente-client" value={form.clientNom} onType={handleClientName} onChoose={selectClient} />
              {!form.nouveauClient && !phoneMissing && form.clientTel && (
                <p className="mt-1.5 flex items-center gap-1.5 text-[13px] text-emerald-700"><UserCheck className="w-3.5 h-3.5" /> Client enregistré, {form.clientTel}</p>
              )}
              {saisieNumero && (
                <div className="mt-3">
                  <label htmlFor="vente-tel" className={LABEL}>Numéro WhatsApp</label>
                  <input id="vente-tel" type="tel" placeholder="90 00 00 00" value={form.clientTel}
                    onChange={e => update({ clientTel: e.target.value, points: "" })} className={`${FIELD} h-11`} />
                  {connu && !memeNom ? (
                    <div role="status" className="mt-2 px-3 py-2.5 rounded-[10px] bg-amber-100 text-amber-800 text-sm">
                      <p className="flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span className="min-w-0 break-words">Ce numéro appartient déjà à <b className="font-semibold">{connu.nom}</b>. Aucun nouveau client ne sera créé.</span>
                      </p>
                      <button type="button" onClick={() => selectClient(connu)} className={`${SECONDARY} mt-2 w-full !bg-white`}>
                        <UserCheck className="w-4 h-4 shrink-0" /> Utiliser ce client
                      </button>
                    </div>
                  ) : (
                    <p className="mt-1.5 text-[13px] text-slate-600">
                      {connu ? "Client déjà enregistré avec ce numéro." : phoneMissing ? "Numéro à compléter pour ce client." : "Nouveau client, enregistré avec la vente."}
                    </p>
                  )}
                </div>
              )}
              {solde !== null && solde > 0 && (
                <p className="mt-1.5 text-[13px] font-semibold text-emerald-700">{formatPoints(solde)}, soit {formatPrice(valeurPoints(solde))}</p>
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

            <VentePaiement form={form} total={total} reste={vente.reste} dette={dette?.montant ?? 0} onChange={update} />

            {/* Delivery */}
            {(SHOW_LIVRAISON || form.avecLivraison) && (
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
            )}

            {/* Note */}
            <div className="pt-2">
              <label htmlFor="vente-note" className={LABEL}>Note</label>
              <textarea id="vente-note" rows={1} placeholder="Facultatif" value={form.note}
                onChange={e => update({ note: e.target.value })} className={`${FIELD} min-h-11 py-2.5 block`} />
            </div>
          </section>
        </div>
      </div>

      {/* ── Total, always at hand on phones ── */}
      <div className={`${COMPACT} lg:hidden fixed inset-x-0 bottom-0 z-20 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-2.5 bg-white shadow-[0_-4px_16px_rgba(15,23,42,0.08)]`}>
        {errorMessage}
        <p className="flex items-center justify-between text-sm text-slate-600">
          Total <span className="text-xl font-bold text-slate-900 tabular-nums">{formatPrice(total)}</span>
        </p>
        <button type="button" onClick={submit} disabled={blocked}
          className="w-full h-12 flex items-center justify-center gap-2 rounded-[10px] bg-emerald-800 text-white text-[14px] font-semibold hover:bg-emerald-900 disabled:opacity-60 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2">
          {saveLabel}
        </button>
      </div>

      {showAttente && (
        <VentesEnAttente ventes={attente} onClose={() => setShowAttente(false)}
          onChange={loadAttente}
          onResume={v => { reprendre(v.contenu); setAttenteId(v.id); setShowAttente(false); }} />
      )}
      {scanning && <ScanProduits articles={articles} onCode={scanned} onClose={() => setScanning(false)} />}
    </div>
  );
}
