"use client";

import { useEffect, useState } from "react";
import { formatPrice } from "@/lib/utils";
import FilterBar from "@/components/admin/FilterBar";

export interface VentesFilters {
  q:        string;
  du:       string; // YYYY-MM-DD
  au:       string;
  vendeur:  string;
  paiement: string;
  statut:   string;
}

export const NO_FILTERS: VentesFilters = { q: "", du: "", au: "", vendeur: "", paiement: "", statut: "" };

const KEYS = Object.keys(NO_FILTERS) as (keyof VentesFilters)[];

export const hasFilters = (f: VentesFilters) => KEYS.some(k => f[k] !== "");

/** Filters as query parameters, used both for the API and the page address. */
export function toParams(f: VentesFilters): URLSearchParams {
  const params = new URLSearchParams();
  for (const k of KEYS) if (f[k]) params.set(k, f[k]);
  return params;
}

export function fromAddress(): VentesFilters {
  const params = new URLSearchParams(window.location.search);
  return KEYS.reduce((f, k) => ({ ...f, [k]: params.get(k) ?? "" }), NO_FILTERS);
}

const PAIEMENTS: Record<string, string> = { complet: "Payé en totalité", acompte: "Acompte", non_paye: "Non payé" };
const STATUTS:   Record<string, string> = { valide: "Validé", brouillon: "Brouillon", annule: "Annulé" };

interface Props {
  filters:  VentesFilters;
  onChange: (f: VentesFilters) => void;
  total:    number;
  montant:  number | null;
}

export default function VentesFilterBar({ filters, onChange, total, montant }: Props) {
  const [vendeurs, setVendeurs] = useState<Record<string, string>>({});

  useEffect(() => {
    fetch("/api/admin/ventes/vendeurs")
      .then(res => res.ok ? res.json() : { items: [] })
      .then((data: { items?: { id: number | "site"; nom: string }[] }) =>
        setVendeurs(Object.fromEntries((data.items ?? []).map(v => [String(v.id), v.nom]))))
      .catch(() => {});
  }, []);

  return (
    <FilterBar
      id="ventes-filtres"
      filters={{ ...filters }}
      selects={[
        { key: "vendeur",  label: "Vendeur",  all: "Tous les vendeurs",  options: vendeurs },
        { key: "paiement", label: "Paiement", all: "Tous les paiements", options: PAIEMENTS },
        { key: "statut",   label: "Statut",   all: "Tous les statuts",   options: STATUTS },
      ]}
      onChange={patch => onChange({ ...filters, ...patch })}
      onClear={() => onChange(NO_FILTERS)}
      canClear={hasFilters(filters)}
      summary={hasFilters(filters) && montant !== null && (
        <p role="status">
          <strong className="text-slate-900">{total}</strong> vente{total > 1 ? "s" : ""} ·{" "}
          <strong className="text-slate-900 tabular-nums">{formatPrice(montant)}</strong>
          {filters.statut === "" && filters.paiement === "" && <span className="text-slate-400"> (hors ventes annulées)</span>}
        </p>
      )}
    />
  );
}
