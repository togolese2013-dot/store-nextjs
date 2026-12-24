/** A variant typed in a form, before the product exists. */
export interface VarianteSaisie {
  key:    string;
  /** "Taille=XL, Couleur=Noir", or just a name */
  texte:  string;
  prix:   string;
  remise: string;
  stock:  string;
  photo:  string;
}

export const nouvelleVariante = (): VarianteSaisie =>
  ({ key: Math.random().toString(36).slice(2), texte: "", prix: "", remise: "", stock: "", photo: "" });

export function lireOptions(texte: string): Record<string, string> {
  const options: Record<string, string> = {};
  texte.split(",").forEach(pair => {
    const [key, ...rest] = pair.split("=");
    if (key?.trim() && rest.length) options[key.trim()] = rest.join("=").trim();
  });
  return options;
}

export const ecrireOptions = (options: Record<string, string>) => Object.entries(options).map(([k, v]) => `${k}=${v}`).join(", ");

export const nomVariante = (texte: string) =>
  Object.values(lireOptions(texte)).filter(Boolean).join(" · ") || texte.trim() || "Variante";

/** Creates the variants of a new product. Returns the names of those which failed. */
export async function creerVariantes(productId: number, variantes: VarianteSaisie[]): Promise<string[]> {
  const results = await Promise.all(variantes.map(async v => {
    const nom = nomVariante(v.texte);
    const ok  = await fetch(`/api/admin/products/${productId}/variants`, {
      method:  "POST",
      headers: { "Content-Type": "application/json" },
      body:    JSON.stringify({
        nom, options: lireOptions(v.texte), reference_sku: null, image_url: v.photo || null,
        prix: Number(v.prix) || 0, remise: Number(v.remise) || 0, stock: Number(v.stock) || 0,
      }),
    }).then(r => r.ok).catch(() => false);
    return ok ? null : nom;
  }));
  return results.filter((nom): nom is string => nom !== null);
}
