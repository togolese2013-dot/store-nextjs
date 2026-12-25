"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Boxes, Pencil, Trash2, X } from "lucide-react";
import type { BoutiqueStockItem } from "@/lib/admin-db";
import { articleDuPack, cleComposant, PACK_PRODUITS_MAX, type Pack } from "@/lib/packs-regles";
import { sendJson } from "@/lib/send-json";
import { formatPrice } from "@/lib/utils";
import { prixVente } from "@/lib/ventes-regles";
import { Champ, Interrupteur } from "@/components/admin/Champ";
import ChoixProduit, { type ChoixOption } from "@/components/admin/ChoixProduit";
import Fenetre, { Boutons, Chargement, Confirmation, Erreur, Flash } from "@/components/admin/Fenetre";
import PageHeader from "@/components/admin/PageHeader";
import { useStockBoutique } from "@/components/admin/RechercheProduit";
import RowMenu from "@/components/admin/RowMenu";
import { CARD, EMPTY, INPUT } from "@/components/admin/ui";
import { AMBER, GREEN, GREY, Tag } from "@/components/admin/VentesTable";

type Produits = Map<string, BoutiqueStockItem>;
const nomComplet = (p: BoutiqueStockItem) => (p.variant_nom ? `${p.nom} — ${p.variant_nom}` : p.nom);

/** Packs sold in the shop. */
export default function PacksManager() {
  const { stock, state, load: loadStock } = useStockBoutique({ epuises: true });
  const [packs,    setPacks]    = useState<Pack[] | null>(null);
  const [error,    setError]    = useState("");
  const [flash,    setFlash]    = useState("");
  const [editing,  setEditing]  = useState<Pack | "new" | null>(null);
  const [deleting, setDeleting] = useState<Pack | null>(null);
  const produits: Produits = useMemo(() => new Map(stock.map(p => [cleComposant(p), p])), [stock]);

  const load = useCallback(async () => {
    try {
      const res  = await fetch("/api/admin/packs", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setPacks(data.items); setError("");
    } catch (err) { setError((err as Error).message || "Les packs n'ont pas pu être chargés."); }
  }, []);
  useEffect(() => { load(); }, [load]);

  function done(message: string) {
    setEditing(null); setDeleting(null); setFlash(message);
    setTimeout(() => setFlash(""), 3500);
    load();
  }

  return (
    <div className="space-y-5">
      <Flash message={flash} />
      <PageHeader title="Packs" ctaLabel="Ajouter un pack" ctaShortLabel="Pack" onCtaClick={() => setEditing("new")} />
      {error && <Erreur message={error} onRetry={load} />}
      {state === "failed" && <Erreur message="Le stock n'a pas pu être chargé." onRetry={loadStock} />}
      {!packs || state === "loading" ? !error && <Chargement /> : packs.length === 0 ? (
        <div className={EMPTY}><Boxes className="w-10 h-10 opacity-30" /><p className="font-semibold">Aucun pack</p><p className="text-sm">Plusieurs produits vendus ensemble, à un seul prix.</p></div>
      ) : (
        <ul className="grid md:grid-cols-2 xl:grid-cols-3 gap-2.5">
          {packs.map(pack => {
            const article = articleDuPack(pack, produits);
            const valeur  = article?.pack.composants.reduce((s, c) => s + c.valeur * c.qty, 0) ?? 0;
            const dispo   = Math.max(0, article?.quantite ?? 0);
            return (
              <li key={pack.id} className={`${CARD} min-w-0 p-5 text-sm`}>
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 font-bold text-slate-900 text-base break-words">{pack.nom}</p>
                  <div className="shrink-0 -mt-1.5 -mr-2">
                    <RowMenu name={pack.nom} overline="Pack" title={pack.nom} amount={formatPrice(pack.prix)} actions={[
                      { label: "Modifier", icon: Pencil, run: () => setEditing(pack) },
                      { label: "Supprimer", icon: Trash2, run: () => setDeleting(pack), danger: true },
                    ]} />
                  </div>
                </div>
                <p className="text-slate-900 tabular-nums"><b className="font-semibold">{formatPrice(pack.prix)}</b>{valeur > pack.prix && `, ${formatPrice(valeur - pack.prix)} de moins que séparément`}</p>
                <ul className="mt-2 text-slate-600">{pack.composants.map(c => <li key={cleComposant(c)} className="break-words">{c.qty} × {c.nom}</li>)}</ul>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {!pack.actif ? <Tag label="Pas en vente" color={GREY} /> : dispo > 0 ? <Tag label={`${dispo} disponible${dispo > 1 ? "s" : ""}`} color={GREEN} /> : <Tag label={article ? "Épuisé" : "Un produit manque"} color={AMBER} />}
                  {article && pack.prix > valeur && <Tag label="Plus cher que séparément" color={AMBER} />}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {editing && <Formulaire pack={editing === "new" ? null : editing} stock={stock} produits={produits} onClose={() => setEditing(null)} onSaved={done} />}
      {deleting && (
        <Confirmation title="Supprimer le pack" subtitle={deleting.nom} message="Les ventes déjà faites ne changent pas." actionLabel="Supprimer" danger onClose={() => setDeleting(null)}
          onConfirm={async () => { const { error: refus } = await sendJson(`/api/admin/packs/${deleting.id}`, "DELETE"); if (!refus) done("Pack supprimé ✓"); return refus; }} />
      )}
    </div>
  );
}

function Formulaire({ pack, stock, produits, onClose, onSaved }: {
  pack: Pack | null; stock: BoutiqueStockItem[]; produits: Produits; onClose: () => void; onSaved: (message: string) => void;
}) {
  const [nom,        setNom]        = useState(pack?.nom ?? "");
  const [prix,       setPrix]       = useState(pack ? String(pack.prix) : "");
  const [actif,      setActif]      = useState(pack?.actif ?? true);
  const [composants, setComposants] = useState(pack?.composants ?? []);
  const [text,       setText]       = useState("");
  const [saving,     setSaving]     = useState(false);
  const [error,      setError]      = useState("");

  const options = useMemo(() => stock.filter(p => !composants.some(c => cleComposant(c) === cleComposant(p))).map((p): ChoixOption & { produit: BoutiqueStockItem } =>
    ({ key: cleComposant(p), nom: nomComplet(p), reference: p.reference, detail: formatPrice(prixVente(p)), produit: p })), [stock, composants]);
  const valeur = composants.reduce((s, c) => { const p = produits.get(cleComposant(c)); return s + (p ? prixVente(p) * c.qty : 0); }, 0);
  const ecart  = valeur - (Number(prix) || 0);

  async function save() {
    if (saving) return;
    setSaving(true); setError("");
    const { error: refus } = await sendJson(pack ? `/api/admin/packs/${pack.id}` : "/api/admin/packs", pack ? "PUT" : "POST", { nom, prix: Number(prix), actif, composants });
    if (refus) { setError(refus); setSaving(false); } else onSaved(pack ? "Pack modifié ✓" : "Pack ajouté ✓");
  }

  return (
    <Fenetre title={pack ? "Modifier le pack" : "Ajouter un pack"} subtitle={pack?.nom} busy={saving} stay onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); save(); }} className="space-y-4">
        <Champ label="Nom"><input type="text" required maxLength={200} value={nom} placeholder="Kit créateur" onChange={e => setNom(e.target.value)} className={INPUT} /></Champ>
        <div>
          <p className="mb-1.5 text-sm font-semibold text-slate-700">Produits</p>
          {composants.length < PACK_PRODUITS_MAX && (
            <ChoixProduit options={options} value={text} placeholder="Ajouter un produit" onText={setText}
              onChoose={({ produit: p }) => { setComposants(list => [...list, { produit_id: p.produit_id, variant_id: p.variant_id ?? null, qty: 1, nom: nomComplet(p) }]); setText(""); }} />
          )}
          <ul className="mt-2 divide-y divide-slate-100">
            {composants.map(c => {
              const key = cleComposant(c);
              return (
                <li key={key} className="py-2 flex items-center gap-2 text-sm">
                  <span className="flex-1 min-w-0 text-slate-900 break-words leading-snug">{c.nom}</span>
                  <input type="number" inputMode="numeric" required min={1} max={1000} aria-label={`Quantité, ${c.nom}`} value={c.qty || ""}
                    onChange={e => setComposants(list => list.map(x => cleComposant(x) === key ? { ...x, qty: Math.trunc(Number(e.target.value)) } : x))} className={`${INPUT} !w-16 !px-2 shrink-0 text-center font-semibold`} />
                  <button type="button" aria-label={`Retirer ${c.nom}`} title="Retirer" onClick={() => setComposants(list => list.filter(x => cleComposant(x) !== key))}
                    className="w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-[10px] text-slate-600 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"><X className="w-4 h-4" /></button>
                </li>
              );
            })}
          </ul>
        </div>
        <Champ label="Prix du pack (FCFA)" help={valeur > 0 ? `Produits séparés : ${formatPrice(valeur)}.${Number(prix) > 0 && ecart > 0 ? ` Le client économise ${formatPrice(ecart)}.` : ""}` : undefined}>
          <input type="number" inputMode="numeric" required min={1} step={1} value={prix} onChange={e => setPrix(e.target.value)} className={`${INPUT} font-semibold tabular-nums`} />
        </Champ>
        <Interrupteur label="En vente" checked={actif} onChange={setActif} />
        {error && <Erreur message={error} />}
        <Boutons label={pack ? "Enregistrer" : "Ajouter"} saving={saving} disabled={composants.length === 0} onClose={onClose} />
      </form>
    </Fenetre>
  );
}
