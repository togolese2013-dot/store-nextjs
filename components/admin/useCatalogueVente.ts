"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { BoutiqueStockItem } from "@/lib/admin-db";
import { articlesDesPacks, type Pack } from "@/lib/packs-regles";
import { garderComplements, lireComplements } from "@/lib/page-hors-ligne";
import { useStockBoutique, type StockState } from "@/components/admin/RechercheProduit";

/** Added to the products of the sale screen: packs, and accessories by product. */
export interface Complements { packs: Pack[]; accessoires: Record<number, number[]> }

const VIDE: Complements = { packs: [], accessoires: {} };
const WAIT_MS = 15_000;

/** The sale goes on without packs nor proposals when they cannot be loaded. */
async function chargerComplements(): Promise<Complements> {
  try {
    const res = await fetch("/api/admin/ventes/complements", { signal: AbortSignal.timeout(WAIT_MS) });
    if (!res.ok) throw new Error(String(res.status));
    const { packs, accessoires } = await res.json() as Complements;
    garderComplements({ packs, accessoires }).catch(() => { /* no room left: only missing offline */ });
    return { packs, accessoires };
  } catch {
    return await lireComplements() ?? VIDE;
  }
}

/** What can be sold: the products of the shop, and the packs made of them. Works offline. */
export function useCatalogueVente() {
  const { stock, setStock, state, stockDu, load: loadStock } = useStockBoutique({ horsLigne: true });
  const [complements, setComplements] = useState<Complements | null>(null);

  const loadComplements = useCallback(async () => {
    const loaded = await chargerComplements();
    setComplements(loaded);
    return loaded;
  }, []);
  useEffect(() => { loadComplements(); }, [loadComplements]);

  // Follows the stock: a product sold here leaves the packs too
  const catalogue = useMemo(() => [...articlesDesPacks(complements?.packs ?? [], stock), ...stock], [complements, stock]);

  /** Resolves to today's articles, or null when they could not be loaded */
  const load = useCallback(async (): Promise<BoutiqueStockItem[] | null> => {
    const [items, { packs }] = await Promise.all([loadStock(), loadComplements()]);
    return items && [...articlesDesPacks(packs, items), ...items];
  }, [loadStock, loadComplements]);

  const ready: StockState = state === "ready" && !complements ? "loading" : state;
  return { stock, setStock, catalogue, accessoires: complements?.accessoires ?? VIDE.accessoires, state: ready, stockDu, load };
}
