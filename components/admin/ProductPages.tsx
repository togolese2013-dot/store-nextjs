"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import type { Category } from "@/lib/utils";
import { Flash } from "@/components/admin/Fenetre";
import PageHeader from "@/components/admin/PageHeader";
import ProductEditor from "@/components/admin/ProductEditor";
import ProductForm from "@/components/admin/ProductForm";
import { CARD } from "@/components/admin/ui";

function Cadre({ title, subtitle, back, children }: { title: string; subtitle?: string; back: string; children: React.ReactNode }) {
  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <PageHeader title={title} subtitle={subtitle}
        extra={<Link href={back} className="h-10 px-4 inline-flex items-center gap-2 bg-slate-200/70 text-slate-700 text-sm font-semibold hover:bg-slate-200 transition-colors"><ArrowLeft className="w-4 h-4" /> Retour</Link>} />
      <div className={`${CARD} p-4 sm:p-6`}>{children}</div>
    </div>
  );
}

export function NewProduct({ categories, marques, entrepotId }: { categories: Category[]; marques: { id: number; nom: string }[]; entrepotId?: number }) {
  const router = useRouter();
  const back   = entrepotId ? "/admin/entrepots" : "/admin/products";
  return (
    <Cadre title="Nouveau produit" subtitle={entrepotId ? "Produit lié à un entrepôt" : undefined} back={back}>
      <ProductForm categories={categories} marques={marques} initial={entrepotId ? { entrepot_id: entrepotId } : undefined}
        onSaved={id => router.push(entrepotId ? back : `/admin/products/${id}`)} onCancel={() => router.push(back)} />
    </Cadre>
  );
}

export function EditProduct({ id, reference }: { id: number; reference: string }) {
  const router = useRouter();
  const [saved, setSaved] = useState(0); // counts the saves: the form is filled again after each one
  const [flash, setFlash] = useState("");
  return (
    <Cadre title="Modifier le produit" subtitle={reference} back="/admin/products">
      <Flash message={flash} />
      <ProductEditor key={saved} productId={id} onCancel={() => router.push("/admin/products")}
        onSaved={() => { setSaved(n => n + 1); setFlash("Produit enregistré ✓"); setTimeout(() => setFlash(""), 3500); }} />
    </Cadre>
  );
}
