"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, Loader2, Package, Pencil, Plus, Settings, Trash2, Warehouse } from "lucide-react";
import { sendJson } from "@/lib/send-json";
import { formatPrice, type Category } from "@/lib/utils";
import { Champ, Interrupteur } from "@/components/admin/Champ";
import EditProductModal from "@/components/admin/EditProductModal";
import Fenetre, { Boutons, Chargement, Confirmation, Erreur, Flash } from "@/components/admin/Fenetre";
import PageHeader from "@/components/admin/PageHeader";
import ProductForm from "@/components/admin/ProductForm";
import { PhotoProduit } from "@/components/admin/ProductsTable";
import RowMenu, { ICON_BUTTON } from "@/components/admin/RowMenu";
import { GREY, Tag } from "@/components/admin/VentesTable";
import { AREA, CARD, EMPTY, INPUT, PRIMARY, SECONDARY } from "@/components/admin/ui";

interface Entrepot { id: number; nom: string; telephone: string | null; adresse: string | null; notes: string | null; actif: boolean }
interface ExternalProduct { id: number; nom: string; reference: string; prix_unitaire: number; prix_entrepot: number | null; actif: boolean; image_url: string | null }

type Products = ExternalProduct[] | "loading" | "failed";
type Window =
  | { kind: "suppliers" }
  | { kind: "supplier"; entrepot: Entrepot | null }
  | { kind: "deleteSupplier"; entrepot: Entrepot }
  | { kind: "add"; entrepot: Entrepot }
  | { kind: "edit" | "delete"; entrepot: Entrepot; product: ExternalProduct };

const produits = (n: number) => `${n} produit${n > 1 ? "s" : ""}`;
const INACTIF  = { label: "Inactif", color: GREY };

export default function EntrepotsManager() {
  const [entrepots, setEntrepots] = useState<Entrepot[] | null>(null);
  const [failed,    setFailed]    = useState(false);
  const [lists,     setLists]     = useState<{ categories: Category[]; marques: { id: number; nom: string }[] }>({ categories: [], marques: [] });
  const [expanded,  setExpanded]  = useState<number[]>([]);
  const [products,  setProducts]  = useState<Record<number, Products>>({});
  const [window,    setWindow]    = useState<Window | null>(null);
  const [flash,     setFlash]     = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const res = await fetch("/api/admin/entrepots");
      if (!res.ok) throw new Error();
      setEntrepots((await res.json()).entrepots ?? []);
    } catch { setFailed(true); }
  }, []);

  useEffect(() => {
    load();
    const list = (url: string) => fetch(url).then(r => r.ok ? r.json() : null).then(d => d?.data ?? []).catch(() => []);
    Promise.all([list("/api/admin/categories"), list("/api/admin/marques")]).then(([categories, marques]) => setLists({ categories, marques }));
  }, [load]);

  const loadProducts = useCallback(async (id: number) => {
    setProducts(all => ({ ...all, [id]: Array.isArray(all[id]) ? all[id] : "loading" }));
    try {
      const res = await fetch(`/api/admin/products?entrepot_id=${id}&limit=100`);
      if (!res.ok) throw new Error();
      const data = await res.json();
      setProducts(all => ({ ...all, [id]: data.products ?? [] }));
    } catch { setProducts(all => ({ ...all, [id]: "failed" })); }
  }, []);

  function toggle(id: number) {
    const open = expanded.includes(id);
    setExpanded(ids => open ? ids.filter(x => x !== id) : [...ids, id]);
    if (!open && !Array.isArray(products[id])) loadProducts(id);
  }

  function showFlash(message: string) {
    setFlash(message);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setFlash(""), 3500);
  }

  const close = () => setWindow(null);
  function productSaved(entrepot: Entrepot, message: string) {
    close(); showFlash(message); loadProducts(entrepot.id);
  }

  return (
    <div className="space-y-5">
      <Flash message={flash} />
      <PageHeader title="Produits externes" subtitle="Récupérés chez un fournisseur à chaque commande"
        ctaLabel="Gérer les fournisseurs" ctaShortLabel="Fournisseurs" ctaIcon={Settings} onCtaClick={() => setWindow({ kind: "suppliers" })} />

      {failed && <Erreur message="Les fournisseurs n'ont pas pu être chargés." onRetry={load} />}
      {!entrepots ? !failed && <Chargement /> : entrepots.length === 0 ? (
        <div className={EMPTY}>
          <Warehouse className="w-10 h-10 opacity-30" /><p className="font-semibold">Aucun fournisseur</p>
          <button type="button" onClick={() => setWindow({ kind: "supplier", entrepot: null })} className={PRIMARY}><Plus className="w-4 h-4" /> Ajouter un fournisseur</button>
        </div>
      ) : (
        <div className="space-y-2 sm:space-y-3">
          {entrepots.map(e => {
            const isOpen = expanded.includes(e.id), list = products[e.id];
            const details = [e.telephone, e.adresse].filter(Boolean).join(" · ");
            return (
              <section key={e.id} className={CARD}>
                <button type="button" aria-expanded={isOpen} onClick={() => toggle(e.id)}
                  className="w-full flex items-center gap-3 p-3.5 sm:px-4 text-left rounded-[12px] hover:bg-slate-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
                  <span className={`w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-[8px] ${e.actif ? "bg-emerald-100 text-emerald-800" : "bg-slate-200/70 text-slate-600"}`}><Warehouse className="w-5 h-5" /></span>
                  <span className="flex-1 min-w-0">
                    <span className="flex flex-wrap items-center gap-2 font-semibold text-slate-900"><span className="min-w-0 break-words">{e.nom}</span>{!e.actif && <Tag {...INACTIF} />}</span>
                    {details && <span className="block text-xs text-slate-600 break-words">{details}</span>}
                  </span>
                  {Array.isArray(list) && <span className="shrink-0 text-sm text-slate-600">{produits(list.length)}</span>}
                  <ChevronDown className={`w-4 h-4 shrink-0 text-slate-500 transition-transform ${isOpen ? "rotate-180" : ""}`} />
                </button>

                {isOpen && (
                  <div className="px-3.5 sm:px-4 pb-3.5 sm:pb-4 space-y-3">
                    {list === "failed" ? <Erreur message="Les produits n'ont pas pu être chargés." onRetry={() => loadProducts(e.id)} />
                      : !Array.isArray(list) ? <p className="py-6 flex justify-center text-slate-500"><Loader2 className="w-6 h-6 animate-spin" /><span className="sr-only">Chargement…</span></p>
                      : list.length === 0 ? <p className="py-4 text-sm text-slate-600">Aucun produit chez ce fournisseur.</p>
                      : (
                        <ul className="divide-y divide-slate-100 border-t border-slate-100">
                          {list.map(p => (
                            <li key={p.id} className="flex items-start gap-3 py-3">
                              <PhotoProduit url={p.image_url} />
                              <div className="flex-1 min-w-0 sm:flex sm:justify-between sm:gap-4">
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold text-slate-900 break-words leading-snug">{p.nom}</p>
                                  <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">{p.reference}{!p.actif && <Tag {...INACTIF} />}</p>
                                </div>
                                <div className="max-sm:mt-1 sm:text-right shrink-0">
                                  <p className="text-sm font-bold text-slate-900 tabular-nums">{formatPrice(p.prix_unitaire)}</p>
                                  {p.prix_entrepot != null && <p className="text-xs text-slate-600 tabular-nums">Achat {formatPrice(p.prix_entrepot)} · marge {formatPrice(p.prix_unitaire - p.prix_entrepot)}</p>}
                                </div>
                              </div>
                              <div className="shrink-0 -mt-1">
                                <RowMenu name={p.nom} overline={e.nom} title={p.nom} amount={formatPrice(p.prix_unitaire)} actions={[
                                  { label: "Modifier", icon: Pencil, run: () => setWindow({ kind: "edit", entrepot: e, product: p }) },
                                  { label: "Supprimer", icon: Trash2, run: () => setWindow({ kind: "delete", entrepot: e, product: p }), danger: true },
                                ]} />
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    <button type="button" onClick={() => setWindow({ kind: "add", entrepot: e })} className={`${SECONDARY} w-full sm:w-auto`}><Plus className="w-4 h-4" /> Ajouter un produit</button>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* ── Products ── */}
      {window?.kind === "add" && (
        <Fenetre title="Nouveau produit externe" subtitle={window.entrepot.nom} wide stay onClose={close}>
          <ProductForm version="externe" {...lists} initial={{ entrepot_id: window.entrepot.id }} onCancel={close} onSaved={() => productSaved(window.entrepot, "Produit créé ✓")} />
        </Fenetre>
      )}
      {window?.kind === "edit" && (
        <EditProductModal externe productId={window.product.id} reference={window.product.reference} onClose={close} onSaved={() => productSaved(window.entrepot, "Produit enregistré ✓")} />
      )}
      {window?.kind === "delete" && (
        <Confirmation title="Supprimer le produit" subtitle={window.product.nom} message="Il disparaît du site. Il ne pourra pas être récupéré." actionLabel="Supprimer" danger onClose={close}
          onConfirm={async () => {
            const { error } = await sendJson(`/api/admin/products/${window.product.id}`, "DELETE");
            if (error) return error;
            productSaved(window.entrepot, "Produit supprimé ✓");
            return null;
          }} />
      )}

      {/* ── Suppliers ── */}
      {window?.kind === "suppliers" && (
        <Fenetre title="Fournisseurs" subtitle="Chez qui les produits externes sont récupérés" onClose={close}>
          <div className="space-y-3">
            {entrepots?.map(e => (
              <div key={e.id} className="flex items-center gap-2 pl-3.5 pr-1.5 py-1.5 rounded-[10px] bg-slate-100">
                <div className="flex-1 min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900"><span className="min-w-0 break-words">{e.nom}</span>{!e.actif && <Tag {...INACTIF} />}</p>
                  {e.telephone && <p className="text-xs text-slate-600">{e.telephone}</p>}
                </div>
                <button type="button" aria-label={`Modifier ${e.nom}`} title="Modifier" onClick={() => setWindow({ kind: "supplier", entrepot: e })} className={ICON_BUTTON}><Pencil className="w-4 h-4" /></button>
                <button type="button" aria-label={`Supprimer ${e.nom}`} title="Supprimer" onClick={() => setWindow({ kind: "deleteSupplier", entrepot: e })} className={ICON_BUTTON}><Trash2 className="w-4 h-4" /></button>
              </div>
            ))}
            <button type="button" onClick={() => setWindow({ kind: "supplier", entrepot: null })} className={`${PRIMARY} w-full`}><Plus className="w-4 h-4" /> Ajouter un fournisseur</button>
          </div>
        </Fenetre>
      )}
      {window?.kind === "supplier" && (
        <SupplierForm entrepot={window.entrepot} onClose={() => setWindow({ kind: "suppliers" })}
          onSaved={() => { setWindow({ kind: "suppliers" }); showFlash("Fournisseur enregistré ✓"); load(); }} />
      )}
      {window?.kind === "deleteSupplier" && (
        <Confirmation title="Supprimer le fournisseur" subtitle={window.entrepot.nom} message="Ses produits restent dans le catalogue, sans fournisseur." actionLabel="Supprimer" danger onClose={() => setWindow({ kind: "suppliers" })}
          onConfirm={async () => {
            const { error } = await sendJson(`/api/admin/entrepots/${window.entrepot.id}`, "DELETE");
            if (error) return error;
            setWindow({ kind: "suppliers" }); showFlash("Fournisseur supprimé ✓"); load();
            return null;
          }} />
      )}
    </div>
  );
}

function SupplierForm({ entrepot, onClose, onSaved }: { entrepot: Entrepot | null; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    nom: entrepot?.nom ?? "", telephone: entrepot?.telephone ?? "", adresse: entrepot?.adresse ?? "", notes: entrepot?.notes ?? "", actif: entrepot ? Boolean(entrepot.actif) : true,
  });
  const [saving, setSaving] = useState(false);
  const [error,  setError]  = useState("");
  const update = (patch: Partial<typeof form>) => setForm(f => ({ ...f, ...patch }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (!form.nom.trim()) { setError("Le nom est requis."); return; }
    setSaving(true); setError("");
    const { error: failure } = await sendJson("/api/admin/entrepots", "POST", { ...(entrepot ? { id: entrepot.id } : {}), ...form });
    if (failure) { setError(failure); setSaving(false); return; }
    onSaved();
  }

  return (
    <Fenetre title={entrepot ? "Modifier le fournisseur" : "Nouveau fournisseur"} busy={saving} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Champ label="Nom"><input autoFocus value={form.nom} onChange={e => update({ nom: e.target.value })} placeholder="Boutique Koffi" className={INPUT} /></Champ>
        <Champ label="Téléphone ou WhatsApp"><input type="tel" value={form.telephone} onChange={e => update({ telephone: e.target.value })} placeholder="+228 90 00 00 00" className={INPUT} /></Champ>
        <Champ label="Adresse"><input value={form.adresse} onChange={e => update({ adresse: e.target.value })} placeholder="Lomé, Grand marché" className={INPUT} /></Champ>
        <Champ label="Note" detail="facultatif"><textarea value={form.notes} rows={2} onChange={e => update({ notes: e.target.value })} className={AREA} /></Champ>
        <Interrupteur checked={form.actif} onChange={actif => update({ actif })} label="Fournisseur actif" />
        {error && <Erreur message={error} />}
        <Boutons label="Enregistrer" saving={saving} closeLabel="Annuler" onClose={onClose} />
      </form>
    </Fenetre>
  );
}
