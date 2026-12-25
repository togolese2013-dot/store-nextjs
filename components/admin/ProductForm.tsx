"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { Category } from "@/lib/utils";
import { formatPrice } from "@/lib/utils";
import { Champ, Interrupteur, Liste, Partie } from "@/components/admin/Champ";
import { Boutons, Erreur } from "@/components/admin/Fenetre";
import PhotosProduit from "@/components/admin/PhotosProduit";
import VariantesSaisie from "@/components/admin/VariantesSaisie";
import VariantsManager from "@/components/admin/VariantsManager";
import { sendJson } from "@/lib/send-json";
import type { ProduitSimple } from "@/lib/accessoires";
import AccessoiresProduit from "@/components/admin/AccessoiresProduit";
import { creerVariantes, type VarianteSaisie } from "@/components/admin/variantes";
import { AREA, INPUT, choice } from "@/components/admin/ui";

const slugChars = (text: string) => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const toSlug    = (name: string) => slugChars(name).replace(/[^a-z0-9_\s]/g, "").trim().replace(/\s+/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");
const trimSlug  = (slug: string) => slug.replace(/^_+|_+$/g, "");

type Num = number | "";
const num = (value: string): Num => value === "" ? "" : Number(value);

export interface ProductData {
  id?:                number;
  reference:          string;
  slug:               string;
  nom:                string;
  description:        string;
  description_longue: string;
  categorie_id:       Num;
  marque_id:          Num;
  prix_unitaire:      Num;
  stock_magasin:      Num;
  stock_boutique:     Num;
  stock_minimum:      Num;
  remise:             Num;
  neuf:               boolean;
  actif:              boolean;
  image_url:          string;
  images:             string[];
  entrepot_id:        number | null;
  prix_entrepot:      Num;
  prod_condition:     "neuf" | "occasion" | "reconditionne";
}

const EMPTY: ProductData = {
  reference: "", slug: "", nom: "", description: "", description_longue: "", categorie_id: "", marque_id: "",
  prix_unitaire: "", stock_magasin: "", stock_boutique: "", stock_minimum: 5, remise: "", neuf: false, actif: true,
  image_url: "", images: [], entrepot_id: null, prix_entrepot: "", prod_condition: "neuf",
};

const CONDITIONS = [
  { value: "neuf",          label: "Neuf" },
  { value: "occasion",      label: "Occasion" },
  { value: "reconditionne", label: "Reconditionné" },
] as const;

interface Entrepot { id: number; nom: string; telephone: string | null; actif: boolean }

interface Props {
  categories: Category[];
  marques?:   { id: number; nom: string }[];
  /** A product to edit must be complete: every field of the form is saved */
  initial?:   Partial<ProductData>;
  /**
   * "rapide": the server gives the reference and the page address.
   * "externe": supplier's product, without stock nor variants
   */
  version?:   "complete" | "rapide" | "externe";
  onSaved:    (id: number) => void;
  onCancel:   () => void;
}

export default function ProductForm({ categories, marques = [], initial, version = "complete", onSaved, onCancel }: Props) {
  const router    = useRouter();
  const productId = initial?.id;
  const isEdit    = productId !== undefined;
  const complete  = version === "complete", externe = version === "externe";

  // The main photo may also be in the list of the others
  const [form, setForm] = useState<ProductData>({ ...EMPTY, ...initial, images: (initial?.images ?? []).filter(url => url !== initial?.image_url) });
  const update = (patch: Partial<ProductData>) => setForm(f => ({ ...f, ...patch }));

  const [slugEdited,    setSlugEdited]    = useState(isEdit);
  const [variantes,     setVariantes]     = useState<VarianteSaisie[]>([]);
  const [variantsCount, setVariantsCount] = useState(0);
  const [entrepots,     setEntrepots]     = useState<Entrepot[]>([]);
  const [schema,        setSchema]        = useState({ hasRemise: true, hasNeuf: true });
  const [sending,       setSending]       = useState(false);
  const [saving,        setSaving]        = useState(false);
  const [error,         setError]         = useState("");

  const [accessoires,   setAccessoires]   = useState<ProduitSimple[] | null>(null); // null: untouched
  const hasVariants = isEdit ? variantsCount > 0 : variantes.length > 0;

  useEffect(() => {
    fetch("/api/admin/schema/columns").then(r => r.ok ? r.json() : null)
      .then(d => { if (d) setSchema({ hasRemise: d.hasRemise, hasNeuf: d.hasNeuf }); }).catch(() => {});
    fetch("/api/admin/entrepots").then(r => r.ok ? r.json() : null)
      .then(d => { if (d?.entrepots) setEntrepots(d.entrepots); }).catch(() => {});
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving || sending) return;
    setSaving(true); setError("");
    const slug = trimSlug(form.slug);
    const payload: Record<string, unknown> = {
      reference:          form.reference,
      ...(slug && version !== "rapide" ? { slug } : isEdit ? {} : { slug: null }),
      nom:                form.nom,
      description:        form.description.trim() || null,
      description_longue: form.description_longue.trim() || null,
      categorie_id:       form.categorie_id || null,
      marque_id:          form.marque_id || null,
      prix_unitaire:      Number(form.prix_unitaire),
      // An untouched stock is not sent: a sale made meanwhile would be cancelled out
      ...(!isEdit || form.stock_magasin  !== initial?.stock_magasin  ? { stock_magasin:  Number(form.stock_magasin) }  : {}),
      ...(!isEdit || form.stock_boutique !== initial?.stock_boutique ? { stock_boutique: Number(form.stock_boutique) } : {}),
      ...(isEdit ? {} : { stock_minimum: form.stock_minimum === "" ? 5 : form.stock_minimum }),
      actif:              form.actif,
      image_url:          form.image_url,
      entrepot_id:        form.entrepot_id,
      prix_entrepot:      form.entrepot_id && form.prix_entrepot !== "" ? form.prix_entrepot : null,
      prod_condition:     form.prod_condition,
    };
    if (schema.hasRemise) payload.remise = Number(form.remise);
    if (schema.hasNeuf)   payload.neuf   = form.neuf;
    if (form.images.length > 0 || isEdit) payload.images = form.images;

    try {
      const res  = await fetch(isEdit ? `/api/admin/products/${productId}` : "/api/admin/products", {
        method: isEdit ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || "Le produit n'a pas été enregistré."); setSaving(false); return; }
      let accessoiresManquants = false;
      if (accessoires) {
        const { error: refus } = await sendJson(`/api/admin/accessoires/${productId ?? data.id}`, "PUT", { ids: accessoires.map(a => a.id) });
        if (refus && isEdit) { setError(`Produit enregistré, mais pas ses accessoires : ${refus}`); setSaving(false); return; }
        accessoiresManquants = refus !== null;
      }
      if (!isEdit && data.id && variantes.length > 0) {
        // The product exists from here on: the missing variants are added from its own page
        const failed = await creerVariantes(data.id, variantes);
        if (failed.length) { router.push(`/admin/products/${data.id}`); return; }
      }
      // The product exists from here on: what is missing is added from its own page
      if (accessoiresManquants) { router.push(`/admin/products/${data.id}`); return; }
      onSaved(productId ?? Number(data.id));
    } catch {
      setError("Erreur réseau : vérifiez le produit avant de recommencer.");
      setSaving(false);
    }
  }

  const marge = form.entrepot_id && form.prix_entrepot !== "" && form.prix_unitaire !== "" ? Number(form.prix_unitaire) - Number(form.prix_entrepot) : null;
  const number = (field: "prix_unitaire" | "remise" | "stock_magasin" | "stock_boutique" | "stock_minimum" | "prix_entrepot", placeholder = "0", required = false) => (
    <input type="number" inputMode="numeric" min={0} value={form[field]} onChange={e => update({ [field]: num(e.target.value) })} placeholder={placeholder} required={required} className={INPUT} />
  );

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="grid md:grid-cols-[190px_minmax(0,1fr)] gap-6">
        <PhotosProduit main={form.image_url} others={form.images} onMain={image_url => update({ image_url })}
          onOthers={change => setForm(f => ({ ...f, images: change(f.images) }))} onBusy={setSending} onError={setError} />

        <div className="min-w-0 space-y-5">
          <Partie title="Informations">
            <div className={complete ? "grid sm:grid-cols-2 gap-4" : ""}>
              <Champ label="Nom du produit">
                <input value={form.nom} required placeholder="Gélatine végétale 500 g" className={INPUT}
                  onChange={e => update({ nom: e.target.value, ...(slugEdited ? {} : { slug: toSlug(e.target.value) }) })} />
              </Champ>
              {complete && <Champ label="Référence">
                <input value={form.reference} required placeholder="gelatine_vegetale_500g" className={INPUT}
                  onChange={e => update({ reference: e.target.value.replace(/\s+/g, "_").toLowerCase() })} />
              </Champ>}
            </div>
            {version !== "rapide" && <Champ label="Adresse de la page" help={`togolese.tg/products/${form.slug || "…"}${slugEdited ? "" : " · créée à partir du nom"}`}>
              <input value={form.slug} placeholder="gelatine_vegetale_500g" className={INPUT}
                onChange={e => { setSlugEdited(true); update({ slug: slugChars(e.target.value).replace(/[^a-z0-9_]/g, "_").replace(/_+/g, "_") }); }}
                onBlur={() => update({ slug: trimSlug(form.slug) })} />
            </Champ>}
            <div className="grid sm:grid-cols-2 gap-4">
              <Champ label="Catégorie">
                <Liste value={form.categorie_id} required={!externe} onChange={e => update({ categorie_id: num(e.target.value) })}>
                  <option value="">{externe ? "Aucune" : "Choisir…"}</option>
                  {categories.map(c => <option key={c.id} value={c.id}>{c.nom}</option>)}
                </Liste>
              </Champ>
              <Champ label="Marque">
                <Liste value={form.marque_id} onChange={e => update({ marque_id: num(e.target.value) })}>
                  <option value="">Aucune</option>
                  {marques.map(m => <option key={m.id} value={m.id}>{m.nom}</option>)}
                </Liste>
              </Champ>
            </div>
            <Champ label="Description courte" detail={`${form.description.length}/250`}>
              <textarea value={form.description} rows={3} maxLength={250} required={!externe} placeholder="Affichée sur les cartes des produits" className={AREA}
                onChange={e => update({ description: e.target.value })} />
            </Champ>
            <Champ label="Description complète" detail="facultatif">
              <textarea value={form.description_longue} rows={5} placeholder="Caractéristiques, matériaux, dimensions…" className={AREA.replace("resize-none", "resize-y")}
                onChange={e => update({ description_longue: e.target.value })} />
            </Champ>
          </Partie>

          <Partie title={externe ? "Prix" : "Prix et stock"}>
            {externe ? (
              <div className="grid grid-cols-2 gap-4">
                <Champ label="Prix du fournisseur (FCFA)">{number("prix_entrepot")}</Champ>
                <Champ label="Prix de vente (FCFA)" help={marge !== null && `Marge : ${formatPrice(marge)}`}>{number("prix_unitaire", "0", true)}</Champ>
              </div>
            ) : hasVariants
              ? <p className="text-sm text-slate-600">Le prix, la remise et le stock se règlent sur chaque variante.</p>
              : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  <Champ label="Prix (FCFA)">{number("prix_unitaire", "25000", true)}</Champ>
                  {schema.hasRemise && <Champ label="Remise (FCFA)" help={Number(form.remise) > 0 && form.prix_unitaire !== "" && `Prix final : ${formatPrice(Math.max(0, Number(form.prix_unitaire) - Number(form.remise)))}`}>{number("remise")}</Champ>}
                  <Champ label="Stock magasin">{number("stock_magasin")}</Champ>
                  {complete && <Champ label="Stock boutique">{number("stock_boutique")}</Champ>}
                  {!isEdit && <Champ label="Alerte sous">{number("stock_minimum", "5")}</Champ>}
                </div>
              )}
            {complete && <div>
              <p className="mb-1.5 text-sm font-semibold text-slate-700">État du produit</p>
              <div role="group" aria-label="État du produit" className="flex flex-wrap gap-2">
                {CONDITIONS.map(c => (
                  <button key={c.value} type="button" aria-pressed={form.prod_condition === c.value} onClick={() => update({ prod_condition: c.value })} className={choice(form.prod_condition === c.value)}>{c.label}</button>
                ))}
              </div>
            </div>}
            <div className="flex flex-wrap gap-x-6">
              <Interrupteur checked={form.actif} onChange={actif => update({ actif })} label="Visible sur le site" />
              {!externe && schema.hasNeuf && <Interrupteur checked={form.neuf} onChange={neuf => update({ neuf })} label="Marquer « Nouveau »" />}
            </div>
          </Partie>

          {externe ? null : isEdit
            ? <Partie title="Variantes" detail="Taille, couleur, modèle…"><VariantsManager productId={productId} onCountChange={setVariantsCount} /></Partie>
            : <VariantesSaisie variantes={variantes} onChange={setVariantes} onError={setError} />}

          {complete && <Partie title="Accessoires compatibles" detail="Affichés sur le site et proposés pendant la vente">
            <AccessoiresProduit productId={productId} value={accessoires} onChange={setAccessoires} />
          </Partie>}

          {complete && <Partie title="Produit externe" detail="Récupéré chez un entrepôt à chaque commande">
            <div className="grid sm:grid-cols-2 gap-4">
              <Champ label="Entrepôt">
                <Liste value={form.entrepot_id ?? ""} onChange={e => update({ entrepot_id: num(e.target.value) || null })}>
                  <option value="">Aucun (produit propre)</option>
                  {entrepots.filter(e => e.actif || e.id === form.entrepot_id).map(e => <option key={e.id} value={e.id}>{e.nom}{e.telephone ? ` · ${e.telephone}` : ""}</option>)}
                </Liste>
              </Champ>
              {form.entrepot_id && <Champ label="Prix de l'entrepôt (FCFA)" help={marge !== null && `Marge : ${formatPrice(marge)}`}>{number("prix_entrepot")}</Champ>}
            </div>
            {form.entrepot_id && <p className="text-sm text-slate-600">Ce produit ne touche pas au stock de la boutique.</p>}
          </Partie>}
        </div>
      </div>

      {error && <Erreur message={error} />}
      <Boutons label={isEdit ? "Enregistrer" : "Créer le produit"} saving={saving} disabled={sending} closeLabel="Annuler" onClose={onCancel} />
    </form>
  );
}
