"use client";

import { useRef, useState } from "react";
import { Building2, Mail, MapPin, Pencil, Phone, Trash2 } from "lucide-react";
import type { Fournisseur } from "@/lib/admin-db";
import { sendJson } from "@/lib/send-json";
import { Champ } from "@/components/admin/Champ";
import Fenetre, { Boutons, Confirmation, Erreur, Flash } from "@/components/admin/Fenetre";
import PageHeader from "@/components/admin/PageHeader";
import RowMenu from "@/components/admin/RowMenu";
import { AREA, CARD, EMPTY, INPUT } from "@/components/admin/ui";

const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

export default function FournisseursManager({ initial }: { initial: Fournisseur[] }) {
  const [list,     setList]     = useState(initial);
  const [search,   setSearch]   = useState("");
  const [editing,  setEditing]  = useState<Fournisseur | "new" | null>(null);
  const [deleting, setDeleting] = useState<Fournisseur | null>(null);
  const [flash,    setFlash]    = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const query = normalize(search.trim());
  const shown = list.filter(f => normalize([f.nom, f.contact, f.telephone, f.email, f.adresse].filter(Boolean).join(" ")).includes(query));
  const reachable = list.filter(f => f.telephone || f.contact).length;

  function done(message: string) {
    setEditing(null); setDeleting(null); setFlash(message);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setFlash(""), 3500);
  }

  return (
    <div className="space-y-5">
      <Flash message={flash} />
      <PageHeader title="Fournisseurs" subtitle={`${list.length} fournisseur${list.length > 1 ? "s" : ""}, dont ${reachable} avec un contact`}
        searchValue={search} onSearchChange={setSearch} onSearch={e => e.preventDefault()} searchPlaceholder="Nom, téléphone…"
        ctaLabel="Ajouter un fournisseur" ctaShortLabel="Ajouter" onCtaClick={() => setEditing("new")} />

      {shown.length === 0 ? (
        <div className={EMPTY}><Building2 className="w-10 h-10 opacity-30" /><p className="font-semibold">{query ? "Aucun résultat" : "Aucun fournisseur"}</p></div>
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-2 sm:gap-3">
          {shown.map(f => (
            <div key={f.id} className={`min-w-0 ${CARD} p-3.5 flex items-start gap-3`}>
              <span className="w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-[8px] bg-emerald-100 text-emerald-800"><Building2 className="w-5 h-5" /></span>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-slate-900 break-words leading-snug">{f.nom}</p>
                {f.contact && <p className="text-xs text-slate-600 break-words">{f.contact}</p>}
                <div className="mt-1.5 space-y-1 text-sm text-slate-700">
                  {f.telephone && <a href={`tel:${f.telephone.replace(/[^\d+]/g, "")}`} className="flex items-center gap-2 hover:underline"><Phone className="w-3.5 h-3.5 shrink-0 text-slate-500" />{f.telephone}</a>}
                  {f.email && <a href={`mailto:${f.email}`} className="flex items-center gap-2 hover:underline"><Mail className="w-3.5 h-3.5 shrink-0 text-slate-500" /><span className="min-w-0 break-all">{f.email}</span></a>}
                  {f.adresse && <p className="flex items-center gap-2"><MapPin className="w-3.5 h-3.5 shrink-0 text-slate-500" /><span className="min-w-0 break-words">{f.adresse}</span></p>}
                </div>
                {f.note && <p className="mt-1.5 text-xs text-slate-600 line-clamp-2 break-words">{f.note}</p>}
              </div>
              <div className="shrink-0 -mt-1 -mr-1.5">
                <RowMenu name={f.nom} overline="Fournisseur" title={f.nom} amount={f.telephone || "sans téléphone"} actions={[
                  { label: "Modifier", icon: Pencil, run: () => setEditing(f) },
                  { label: "Supprimer", icon: Trash2, run: () => setDeleting(f), danger: true },
                ]} />
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <FournisseurForm fournisseur={editing === "new" ? null : editing} onClose={() => setEditing(null)}
          onSaved={saved => {
            setList(l => [...l.filter(f => f.id !== saved.id), saved].sort((a, b) => a.nom.localeCompare(b.nom, "fr")));
            done("Fournisseur enregistré ✓");
          }} />
      )}
      {deleting && (
        <Confirmation title="Supprimer le fournisseur" subtitle={deleting.nom} message="Il ne pourra pas être récupéré." actionLabel="Supprimer" danger onClose={() => setDeleting(null)}
          onConfirm={async () => {
            const { error } = await sendJson(`/api/admin/fournisseurs/${deleting.id}`, "DELETE");
            if (error) return error;
            setList(l => l.filter(f => f.id !== deleting.id));
            done("Fournisseur supprimé ✓");
            return null;
          }} />
      )}
    </div>
  );
}

function FournisseurForm({ fournisseur, onClose, onSaved }: { fournisseur: Fournisseur | null; onClose: () => void; onSaved: (f: Fournisseur) => void }) {
  const [form, setForm] = useState({
    nom: fournisseur?.nom ?? "", contact: fournisseur?.contact ?? "", telephone: fournisseur?.telephone ?? "",
    email: fournisseur?.email ?? "", adresse: fournisseur?.adresse ?? "", note: fournisseur?.note ?? "",
  });
  const [saving, setSaving] = useState(false);
  const [error,  setError]  = useState("");
  const field = (key: keyof typeof form, type = "text", placeholder = "") => (
    <input type={type} value={form[key]} placeholder={placeholder} autoFocus={key === "nom"} onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))} className={INPUT} />
  );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (!form.nom.trim()) { setError("Le nom est requis."); return; }
    setSaving(true); setError("");
    const { error: failure, data } = await sendJson(`/api/admin/fournisseurs${fournisseur ? `/${fournisseur.id}` : ""}`, fournisseur ? "PUT" : "POST", form);
    if (failure) { setError(failure); setSaving(false); return; }
    onSaved({ ...form, id: fournisseur?.id ?? Number(data.id), created_at: fournisseur?.created_at ?? new Date().toISOString() });
  }

  return (
    <Fenetre title={fournisseur ? "Modifier le fournisseur" : "Nouveau fournisseur"} busy={saving} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Champ label="Nom">{field("nom", "text", "Grossiste ABC")}</Champ>
        <Champ label="Personne à contacter" detail="facultatif">{field("contact")}</Champ>
        <Champ label="Téléphone" detail="facultatif">{field("telephone", "tel", "+228 90 00 00 00")}</Champ>
        <Champ label="E-mail" detail="facultatif">{field("email", "email")}</Champ>
        <Champ label="Adresse" detail="facultatif">{field("adresse")}</Champ>
        <Champ label="Note" detail="facultatif"><textarea value={form.note} rows={2} onChange={e => setForm(f => ({ ...f, note: e.target.value }))} className={AREA} /></Champ>
        {error && <Erreur message={error} />}
        <Boutons label="Enregistrer" saving={saving} closeLabel="Annuler" onClose={onClose} />
      </form>
    </Fenetre>
  );
}
