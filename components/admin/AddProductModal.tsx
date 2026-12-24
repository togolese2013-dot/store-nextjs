"use client";

import type { Category } from "@/lib/utils";
import Fenetre from "@/components/admin/Fenetre";
import ProductForm from "@/components/admin/ProductForm";

interface Props {
  categories: Category[];
  marques:    { id: number; nom: string }[];
  onClose:    () => void;
  onSaved:    () => void;
}

export default function AddProductModal({ categories, marques, onClose, onSaved }: Props) {
  return (
    <Fenetre title="Ajouter un produit" wide stay onClose={onClose}>
      <ProductForm version="rapide" categories={categories} marques={marques} onSaved={onSaved} onCancel={onClose} />
    </Fenetre>
  );
}
