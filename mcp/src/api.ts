/**
 * Calls to the Togolese Shop API (backend/), read only.
 * The key is the one set as MCP_API_KEY on the backend: it opens a few GET routes, nothing else.
 */

const API_URL = (process.env.API_URL || "https://api.togolese.tg").replace(/\/+$/, "");
const API_KEY = process.env.MCP_API_KEY || "";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export function checkConfig(): string[] {
  const missing: string[] = [];
  if (API_KEY.length < 32) missing.push("MCP_API_KEY (32 caractères ou plus)");
  return missing;
}

export async function apiGet<T>(path: string, query: Record<string, string | number | undefined> = {}): Promise<T> {
  const url = new URL(`${API_URL}${path}`);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
  }
  const res = await fetch(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${API_KEY}`, Accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.json().catch(() => null) as { error?: string } | null;
  if (!res.ok) {
    const reason = body?.error || res.statusText;
    if (res.status === 401) throw new ApiError("L'API refuse la clé : vérifiez MCP_API_KEY des deux côtés.", 401);
    throw new ApiError(`L'API a répondu ${res.status} : ${reason}`, res.status);
  }
  return body as T;
}

// ── Shapes returned by the API (only the fields used here) ──────────────────

export interface FactureItem {
  nom: string;
  reference: string;
  qty: number;
  prix: number;
  total: number;
  produit_id?: number;
  variant_id?: number;
}

export interface Facture {
  id: number;
  reference: string;
  client_nom: string;
  items: string | FactureItem[] | null;
  total: number;
  remise: number;
  mode_paiement: string | null;
  statut_paiement: string | null;
  statut: "brouillon" | "valide" | "paye" | "annule";
  retour_de?: number | null;
  vendeur: string | null;
  source: string | null;
  created_at: string;
  vendu_le?: string | null;
}

export interface FacturesPage {
  items: Facture[];
  total: number;
  montant: number;
}

export interface BoutiqueStockItem {
  produit_id: number;
  variant_id?: number | null;
  variant_nom?: string | null;
  nom: string;
  reference: string;
  categorie_nom: string;
  prix_unitaire: number;
  remise: number;
  quantite: number;
  seuil_alerte: number;
  entrepot_nom?: string | null;
  externe: boolean | number;
}

export interface StockBoutiqueResponse {
  stats: { total_produits: number; valeur_boutique: number; valeur_dormante: number; stock_faible: number; epuises: number };
  items: BoutiqueStockItem[];
  total: number;
}

export interface ProduitMagasin {
  produit_id: number;
  nom: string;
  reference: string;
  stock: number;
  variant_id?: number | null;
}

export interface ProductSearchItem {
  id: number;
  variantId: number | null;
  nom: string;
  reference: string;
  prix_unitaire: number;
  stock: number | null;
}
