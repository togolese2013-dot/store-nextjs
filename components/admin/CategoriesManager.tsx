"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FolderOpen, Package, Pencil, Tag as TagIcon, Trash2 } from "lucide-react";
import type { AdminCategory, AdminMarque } from "@/lib/admin-db";
import { sendJson } from "@/lib/send-json";
import { Champ } from "@/components/admin/Champ";
import Fenetre, { Boutons, Confirmation, Erreur, Flash } from "@/components/admin/Fenetre";
import PageHeader from "@/components/admin/PageHeader";
import RowMenu from "@/components/admin/RowMenu";
import TabBar from "@/components/admin/TabBar";
import { Carte } from "@/components/admin/VentesStats";
import { AREA, CARD, EMPTY, INPUT } from "@/components/admin/ui";

type Item = AdminCategory | AdminMarque;
type Kind = "categories" | "marques";

const KINDS = {
  categories: { title: "Catégories", one: "catégorie", empty: "Aucune catégorie", placeholder: "Électronique", icon: FolderOpen, products: (id: number) => `/admin/products?category=${id}` },
  marques:    { title: "Marques",    one: "marque",    empty: "Aucune marque",    placeholder: "Samsung",      icon: TagIcon,    products: (id: number) => `/admin/products?brand=${id}` },
} as const;

const byName    = (a: Item, b: Item) => a.nom.localeCompare(b.nom, "fr");
const produits  = (n: number) => n === 0 ? "Aucun produit" : `${n} produit${n > 1 ? "s" : ""}`;
const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

export default function CategoriesManager({ initialCategories, initialMarques = [] }: { initialCategories: AdminCategory[]; initialMarques?: AdminMarque[] }) {
  const router = useRouter();
  const [lists,    setLists]    = useState<Record<Kind, Item[]>>({ categories: initialCategories, marques: initialMarques });
  const [kind,     setKind]     = useState<Kind>("categories");
  const [search,   setSearch]   = useState("");
  const [editing,  setEditing]  = useState<Item | "new" | null>(null);
  const [deleting, setDeleting] = useState<Item | null>(null);
  const [flash,    setFlash]    = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const cfg   = KINDS[kind];
  const list  = lists[kind];
  const shown = list.filter(i => normalize(`${i.nom} ${i.description}`).includes(normalize(search.trim())));
  const update = (change: (items: Item[]) => Item[]) => setLists(l => ({ ...l, [kind]: change(l[kind]) }));

  function done(message: string) {
    setEditing(null); setDeleting(null); setFlash(message);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setFlash(""), 3500);
  }

  return (
    <div className="space-y-5">
      <Flash message={flash} />
      <PageHeader title={cfg.title} searchValue={search} onSearchChange={setSearch} onSearch={e => e.preventDefault()} searchPlaceholder="Nom"
        ctaLabel={`Ajouter une ${cfg.one}`} ctaShortLabel="Ajouter" onCtaClick={() => setEditing("new")} />

      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <Carte title="Catégories" icon={FolderOpen} value={String(lists.categories.length)}>{null}</Carte>
        <Carte title="Marques" icon={TagIcon} value={String(lists.marques.length)}>{null}</Carte>
        <Carte title="Produits classés" icon={Package} value={String(lists.categories.reduce((sum, c) => sum + c.nb_produits, 0))}>{null}</Carte>
      </div>

      <TabBar active={kind} onChange={key => { setKind(key as Kind); setSearch(""); }}
        tabs={[{ key: "categories", label: "Catégories", count: lists.categories.length }, { key: "marques", label: "Marques", count: lists.marques.length }]} />

      {shown.length === 0 ? (
        <div className={EMPTY}><cfg.icon className="w-10 h-10 opacity-30" /><p className="font-semibold">{search.trim() ? "Aucun résultat" : cfg.empty}</p></div>
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-2 sm:gap-3">
          {shown.map(item => (
            <div key={item.id} className={`min-w-0 ${CARD} p-3.5 flex items-start gap-3`}>
              <span className="w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-[8px] bg-emerald-100 text-emerald-800"><cfg.icon className="w-5 h-5" /></span>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-slate-900 break-words leading-snug">{item.nom}</p>
                {item.nb_produits > 0
                  ? <button type="button" onClick={() => router.push(cfg.products(item.id))} className="text-xs text-slate-600 underline underline-offset-2 hover:text-slate-900">{produits(item.nb_produits)}</button>
                  : <p className="text-xs text-slate-600">{produits(0)}</p>}
                {item.description && <p className="mt-1.5 text-sm text-slate-600 line-clamp-2 break-words">{item.description}</p>}
              </div>
              <div className="shrink-0 -mt-1 -mr-1.5">
                <RowMenu name={item.nom} overline={cfg.title} title={item.nom} amount={produits(item.nb_produits)} actions={[
                  ...(item.nb_produits > 0 ? [{ label: "Voir les produits", icon: Package, run: () => router.push(cfg.products(item.id)) }] : []),
                  { label: "Modifier", icon: Pencil, run: () => setEditing(item) },
                  { label: "Supprimer", icon: Trash2, run: () => setDeleting(item), danger: true },
                ]} />
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <ItemForm kind={kind} item={editing === "new" ? null : editing} onClose={() => setEditing(null)}
          onSaved={saved => {
            update(items => [...items.filter(i => i.id !== saved.id), saved].sort(byName));
            done(editing === "new" ? "Ajout enregistré ✓" : "Modification enregistrée ✓");
          }} />
      )}
      {deleting && (
        <Confirmation title={`Supprimer la ${cfg.one}`} subtitle={deleting.nom} actionLabel="Supprimer" danger onClose={() => setDeleting(null)}
          message={deleting.nb_produits > 0 ? `${produits(deleting.nb_produits)} ${deleting.nb_produits > 1 ? "restent" : "reste"} en vente, sans cette ${cfg.one}.` : "Aucun produit ne l'utilise."}
          onConfirm={async () => {
            const { error } = await sendJson(`/api/admin/${kind}/${deleting.id}`, "DELETE");
            if (error) return error;
            update(items => items.filter(i => i.id !== deleting.id));
            done("Suppression enregistrée ✓");
            return null;
          }} />
      )}
    </div>
  );
}

function ItemForm({ kind, item, onClose, onSaved }: { kind: Kind; item: Item | null; onClose: () => void; onSaved: (item: Item) => void }) {
  const [nom,         setNom]         = useState(item?.nom ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [saving,      setSaving]      = useState(false);
  const [error,       setError]       = useState("");
  const { one, placeholder } = KINDS[kind];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const body = { nom: nom.trim(), description: description.trim() };
    if (!body.nom) { setError("Le nom est requis."); return; }
    setSaving(true); setError("");
    const { error: failure, data } = await sendJson(`/api/admin/${kind}${item ? `/${item.id}` : ""}`, item ? "PATCH" : "POST", body);
    if (failure) { setError(failure); setSaving(false); return; }
    onSaved({ ...body, id: item?.id ?? Number(data.id), nb_produits: item?.nb_produits ?? 0 });
  }

  return (
    <Fenetre title={item ? `Modifier la ${one}` : `Nouvelle ${one}`} busy={saving} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Champ label="Nom"><input autoFocus value={nom} onChange={e => setNom(e.target.value)} placeholder={placeholder} className={INPUT} /></Champ>
        <Champ label="Description" detail="facultatif"><textarea value={description} rows={3} onChange={e => setDescription(e.target.value)} className={AREA} /></Champ>
        {error && <Erreur message={error} />}
        <Boutons label="Enregistrer" saving={saving} closeLabel="Annuler" onClose={onClose} />
      </form>
    </Fenetre>
  );
}
