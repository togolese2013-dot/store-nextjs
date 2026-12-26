import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  apiGet, type Facture, type FactureItem, type FacturesPage, type ProduitMagasin,
  type ProductSearchItem, type StockBoutiqueResponse,
} from "./api.js";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_VENTES = 1000; // 10 pages of 100: enough for a month of the shop, and a reply that stays readable

const text = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const fail = (err: unknown) => ({
  isError: true,
  content: [{ type: "text" as const, text: err instanceof Error ? err.message : "Erreur inconnue" }],
});

function lignes(items: Facture["items"]): FactureItem[] {
  if (!items) return [];
  if (Array.isArray(items)) return items;
  try {
    const parsed = JSON.parse(items);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const isExterne = (externe: boolean | number) => externe === true || externe === 1;

export function registerTools(server: McpServer) {
  server.registerTool("ventes_periode", {
    title: "Ventes sur une période",
    description:
      "Liste les ventes (factures) de la boutique et du site entre deux dates incluses, avec le total encaissé, " +
      "les chiffres par vendeur et les produits les plus vendus. Montants en FCFA. Les ventes annulées sont listées mais pas comptées.",
    inputSchema: {
      du: z.string().regex(DAY).describe("Premier jour, AAAA-MM-JJ"),
      au: z.string().regex(DAY).describe("Dernier jour inclus, AAAA-MM-JJ"),
      statut: z.enum(["brouillon", "valide", "annule"]).optional().describe("Ne garder qu'un statut"),
      paiement: z.enum(["complet", "acompte", "non_paye"]).optional().describe("Ne garder qu'un état de paiement"),
      recherche: z.string().max(100).optional().describe("Nom ou téléphone du client, ou référence de la vente"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ du, au, statut, paiement, recherche }) => {
    try {
      const ventes: Facture[] = [];
      let total = 0;
      let montant = 0;
      for (let offset = 0; offset < MAX_VENTES; offset += 100) {
        const page = await apiGet<FacturesPage>("/api/admin/ventes/factures", {
          du, au, statut, paiement, q: recherche, limit: 100, offset,
        });
        total = page.total;
        montant = page.montant;
        ventes.push(...page.items);
        if (page.items.length < 100 || ventes.length >= total) break;
      }

      const comptees = ventes.filter(v => v.statut !== "annule");
      const parVendeur = new Map<string, { ventes: number; montant: number }>();
      const parProduit = new Map<string, { nom: string; reference: string; quantite: number; montant: number }>();
      for (const v of comptees) {
        const vendeur = v.vendeur || "Inconnu";
        const ligne = parVendeur.get(vendeur) ?? { ventes: 0, montant: 0 };
        ligne.ventes += 1;
        ligne.montant += Number(v.total) || 0;
        parVendeur.set(vendeur, ligne);
        if (v.retour_de) continue; // a return gives products back, it does not sell them
        for (const item of lignes(v.items)) {
          const key = `${item.produit_id ?? item.reference}:${item.variant_id ?? ""}`;
          const p = parProduit.get(key) ?? { nom: item.nom, reference: item.reference, quantite: 0, montant: 0 };
          p.quantite += Number(item.qty) || 0;
          p.montant += Number(item.total) || 0;
          parProduit.set(key, p);
        }
      }

      return text({
        periode: { du, au },
        nombre_de_ventes: total,
        montant_total_fcfa: montant,
        ventes_lues: ventes.length,
        incomplet: ventes.length < total ? `Seules les ${ventes.length} ventes les plus récentes sont détaillées.` : undefined,
        par_vendeur: [...parVendeur.entries()].map(([vendeur, l]) => ({ vendeur, ...l })).sort((a, b) => b.montant - a.montant),
        produits_les_plus_vendus: [...parProduit.values()].sort((a, b) => b.quantite - a.quantite).slice(0, 15),
        ventes: ventes.map(v => ({
          reference: v.reference,
          date: v.vendu_le || v.created_at,
          client: v.client_nom,
          total_fcfa: Number(v.total),
          remise_fcfa: Number(v.remise) || 0,
          statut: v.statut,
          paiement: v.statut_paiement,
          mode_paiement: v.mode_paiement,
          vendeur: v.vendeur,
          retour: Boolean(v.retour_de),
        })),
      });
    } catch (err) {
      return fail(err);
    }
  });

  server.registerTool("stock_actuel", {
    title: "Stock actuel",
    description:
      "Stock de la boutique (par défaut) ou du magasin, produit par produit et variante par variante, " +
      "avec la valeur du stock boutique. Les produits gardés chez un fournisseur sont marqués externes : leur quantité n'est pas un vrai stock.",
    inputSchema: {
      lieu: z.enum(["boutique", "magasin"]).default("boutique").describe("boutique : stock en vente ; magasin : réserve"),
      recherche: z.string().max(100).optional().describe("Nom ou référence du produit"),
      disponibles_seulement: z.boolean().default(false).describe("Boutique : ne garder que ce qui est en stock"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ lieu, recherche, disponibles_seulement }) => {
    try {
      if (lieu === "magasin") {
        const { produits } = await apiGet<{ produits: ProduitMagasin[] }>("/api/admin/stock/produits");
        const q = recherche?.toLowerCase();
        const liste = q ? produits.filter(p => `${p.nom} ${p.reference}`.toLowerCase().includes(q)) : produits;
        return text({
          lieu: "magasin",
          produits: liste.length,
          unites: liste.reduce((s, p) => s + (Number(p.stock) || 0), 0),
          stock: liste.map(p => ({ nom: p.nom, reference: p.reference, quantite: Number(p.stock) })),
        });
      }
      const data = await apiGet<StockBoutiqueResponse>("/api/admin/stock-boutique", {
        q: recherche, filter: disponibles_seulement ? "disponible" : "all", limit: 500,
      });
      return text({
        lieu: "boutique",
        resume: data.stats,
        lignes: data.total,
        incomplet: data.items.length < data.total ? `Seules ${data.items.length} lignes sur ${data.total} sont listées.` : undefined,
        stock: data.items.map(i => ({
          nom: i.nom,
          reference: i.reference,
          categorie: i.categorie_nom || undefined,
          quantite: isExterne(i.externe) ? null : Number(i.quantite),
          seuil_alerte: Number(i.seuil_alerte),
          prix_fcfa: Number(i.prix_unitaire),
          externe: isExterne(i.externe) ? i.entrepot_nom || true : undefined,
        })),
      });
    } catch (err) {
      return fail(err);
    }
  });

  server.registerTool("stock_faible", {
    title: "Produits à réapprovisionner",
    description: "Produits de la boutique en rupture ou sous leur seuil d'alerte, les ruptures en premier.",
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => {
    try {
      const [epuises, faibles] = await Promise.all([
        apiGet<StockBoutiqueResponse>("/api/admin/stock-boutique", { filter: "epuise", limit: 500 }),
        apiGet<StockBoutiqueResponse>("/api/admin/stock-boutique", { filter: "faible", limit: 500 }),
      ]);
      const ligne = (i: StockBoutiqueStockLine) => ({
        nom: i.nom, reference: i.reference, quantite: Number(i.quantite), seuil_alerte: Number(i.seuil_alerte),
      });
      return text({
        en_rupture: epuises.total,
        sous_le_seuil: faibles.total,
        ruptures: epuises.items.map(ligne),
        stock_faible: faibles.items.map(ligne).sort((a, b) => a.quantite - b.quantite),
      });
    } catch (err) {
      return fail(err);
    }
  });

  server.registerTool("chercher_produit", {
    title: "Chercher un produit",
    description: "Cherche un produit par nom ou référence : prix de vente du jour et stock boutique, une ligne par variante.",
    inputSchema: {
      recherche: z.string().min(1).max(100).describe("Nom ou référence du produit"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ recherche }) => {
    try {
      const { products } = await apiGet<{ products: ProductSearchItem[] }>("/api/admin/products/search", { q: recherche, limit: 50 });
      return text({
        resultats: products.length,
        produits: products.map(p => ({
          id: p.id,
          variante: p.variantId,
          nom: p.nom,
          reference: p.reference,
          prix_fcfa: Number(p.prix_unitaire),
          stock_boutique: p.stock, // null: kept by a supplier
        })),
      });
    } catch (err) {
      return fail(err);
    }
  });
}

type StockBoutiqueStockLine = StockBoutiqueResponse["items"][number];
