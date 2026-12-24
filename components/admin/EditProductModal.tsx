"use client";

import Fenetre from "@/components/admin/Fenetre";
import ProductEditor from "@/components/admin/ProductEditor";

export default function EditProductModal({ productId, reference, externe, onClose, onSaved }: { productId: number; reference: string; externe?: boolean; onClose: () => void; onSaved: () => void }) {
  return (
    <Fenetre title="Modifier le produit" subtitle={reference} wide stay onClose={onClose}>
      <ProductEditor productId={productId} externe={externe} onSaved={onSaved} onCancel={onClose} />
    </Fenetre>
  );
}
