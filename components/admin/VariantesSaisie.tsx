"use client";

import { Plus, Trash2 } from "lucide-react";
import { Champ, Partie } from "@/components/admin/Champ";
import { PhotoVariante } from "@/components/admin/PhotosProduit";
import { ICON_BUTTON } from "@/components/admin/RowMenu";
import { INPUT, SECONDARY } from "@/components/admin/ui";
import { nouvelleVariante, type VarianteSaisie } from "@/components/admin/variantes";

/** Variants of a product being created. */
export default function VariantesSaisie({ variantes, onChange, onError }: {
  variantes: VarianteSaisie[];
  onChange:  (change: (list: VarianteSaisie[]) => VarianteSaisie[]) => void;
  onError:   (message: string) => void;
}) {
  const update = (key: string, patch: Partial<VarianteSaisie>) => onChange(list => list.map(v => v.key === key ? { ...v, ...patch } : v));

  return (
    <Partie title="Variantes" detail="Taille, couleur… (facultatif)"
      action={<button type="button" onClick={() => onChange(list => [...list, nouvelleVariante()])} className={`${SECONDARY} shrink-0`}><Plus className="w-4 h-4" /> Ajouter</button>}>
      {variantes.length === 0
        ? <p className="text-sm text-slate-600">Aucune variante : le prix et le stock du produit sont utilisés.</p>
        : variantes.map((v, i) => (
          <div key={v.key} className="p-3 rounded-[12px] bg-slate-50 space-y-3">
            <div className="flex items-start gap-2">
              <PhotoVariante url={v.photo} onChange={photo => update(v.key, { photo })} onError={onError} />
              <input aria-label={`Options de la variante ${i + 1}`} value={v.texte} onChange={e => update(v.key, { texte: e.target.value })} placeholder="Taille=XL, Couleur=Noir" className={`${INPUT} flex-1 min-w-0`} />
              <button type="button" aria-label={`Supprimer la variante ${i + 1}`} onClick={() => onChange(list => list.filter(x => x.key !== v.key))} className={`${ICON_BUTTON} h-11 shrink-0`}><Trash2 className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {([["prix", "Prix"], ["remise", "Remise"], ["stock", "Stock"]] as const).map(([field, label]) => (
                <Champ key={field} label={label}>
                  <input type="number" inputMode="numeric" min={0} value={v[field]} onChange={e => update(v.key, { [field]: e.target.value })} placeholder="0" className={INPUT} />
                </Champ>
              ))}
            </div>
          </div>
        ))}
    </Partie>
  );
}
