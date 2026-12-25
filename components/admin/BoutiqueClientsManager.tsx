"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Users, Eye, Pencil, Trash2 } from "lucide-react";
import PageHeader from "@/components/admin/PageHeader";
import TabBar from "@/components/admin/TabBar";
import Pagination from "@/components/admin/Pagination";
import RowMenu, { ICON_BUTTON } from "@/components/admin/RowMenu";
import ClientFormModal from "@/components/admin/ClientFormModal";
import { Chargement, Confirmation } from "@/components/admin/Fenetre";
import { CARD, EMPTY, SECONDARY, TD, TH, TH_END, THEAD } from "@/components/admin/ui";
import { formatPrice } from "@/lib/utils";
import type { BoutiqueClient } from "@/lib/admin-db";

type Filtre = "tous" | "debiteurs" | "dettes";

const LIMIT = 30;
const TYPES: Record<string, string> = { particulier: "Particulier", professionnel: "Professionnel" };

const soldeColor = (solde: number) => (solde > 0 ? "text-emerald-700" : solde < 0 ? "text-red-700" : "text-slate-600");

export default function BoutiqueClientsManager() {
  const router = useRouter();
  const [clients,   setClients]   = useState<BoutiqueClient[]>([]);
  const [total,     setTotal]     = useState(0);
  const [counts,    setCounts]    = useState({ tous: 0, debiteurs: 0, dettes: 0 });
  const [page,      setPage]      = useState(1);
  const [search,    setSearch]    = useState("");
  const [query,     setQuery]     = useState("");
  const [filtre,    setFiltre]    = useState<Filtre>("tous");
  const [loading,   setLoading]   = useState(true);
  const [modal,     setModal]     = useState<Partial<BoutiqueClient> | false>(false);
  const [toDelete,  setToDelete]  = useState<BoutiqueClient | null>(null);
  const [migNeeded, setMigNeeded] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const qs = new URLSearchParams({ page: String(page), q: query, filtre });
    const res = await fetch(`/api/admin/boutique-clients?${qs}`, { credentials: "include" });
    const data = await res.json();
    if (res.ok) {
      setClients(data.data);
      setTotal(data.total);
      if (data._migrationNeeded) setMigNeeded(true);
    }
    setLoading(false);
  }, [page, query, filtre]);

  // Load counts for tabs
  const loadCounts = useCallback(async () => {
    const [r1, r2, r3] = await Promise.all([
      fetch("/api/admin/boutique-clients?filtre=tous&page=1&q=", { credentials: "include" }).then(r => r.json()),
      fetch("/api/admin/boutique-clients?filtre=debiteurs&page=1&q=", { credentials: "include" }).then(r => r.json()),
      fetch("/api/admin/boutique-clients?filtre=dettes&page=1&q=", { credentials: "include" }).then(r => r.json()),
    ]);
    setCounts({ tous: r1.total ?? 0, debiteurs: r2.total ?? 0, dettes: r3.total ?? 0 });
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadCounts(); }, [loadCounts]);

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    setPage(1);
    setQuery(search);
  }

  function refresh() { load(); loadCounts(); }

  async function remove(client: BoutiqueClient): Promise<string | null> {
    const res = await fetch(`/api/admin/boutique-clients/${client.id}`, { method: "DELETE", credentials: "include" });
    if (!res.ok) return (await res.json().catch(() => ({}))).error ?? "Le client n'a pas été supprimé.";
    setToDelete(null);
    refresh();
    return null;
  }

  // What the client bought; the two other tabs are about what is owed
  const ventes  = filtre === "tous";
  const montant = (c: BoutiqueClient) => formatPrice(ventes ? c.total_ventes : c.solde);
  const couleur = (c: BoutiqueClient) => (ventes ? "text-slate-900" : soldeColor(c.solde));

  const actions = (c: BoutiqueClient) => (
    <div className="flex items-center justify-end gap-0.5" onClick={e => e.stopPropagation()}>
      <button type="button" aria-label={`Voir la fiche de ${c.nom}`} title="Voir la fiche" onClick={() => router.push(`/admin/boutique-clients/${c.id}`)} className={ICON_BUTTON}>
        <Eye className="w-4 h-4" />
      </button>
      <RowMenu name={c.nom} overline={TYPES[c.type_client] ?? c.type_client} title={c.nom} amount={montant(c)} actions={[
        { label: "Modifier",  icon: Pencil, run: () => setModal(c) },
        { label: "Supprimer", icon: Trash2, run: () => setToDelete(c), danger: true },
      ]} />
    </div>
  );
  const name = (c: BoutiqueClient) => (
    <Link href={`/admin/boutique-clients/${c.id}`} onClick={e => e.stopPropagation()} className="font-semibold text-slate-900 break-words hover:underline">{c.nom}</Link>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Clients"
        searchValue={search}
        onSearchChange={setSearch}
        onSearch={handleSearch}
        searchPlaceholder="Nom, tél."
        ctaLabel="Ajouter un client"
        ctaShortLabel="Client"
        onCtaClick={() => setModal({})}
      />

      <TabBar
        tabs={[
          { key: "tous",      label: "Tous",      count: counts.tous },
          { key: "debiteurs", label: "Débiteurs", count: counts.debiteurs },
          { key: "dettes",    label: "Dettes",    count: counts.dettes },
        ]}
        active={filtre}
        onChange={k => { setFiltre(k as Filtre); setPage(1); }}
      />

      {migNeeded ? (
        <div className={EMPTY}>
          <Users className="w-10 h-10 opacity-30" />
          <p className="font-semibold">Migration requise</p>
          <p className="text-sm">Exécutez <code className="text-xs">scripts/boutique-clients-migration.sql</code> sur votre base de données.</p>
        </div>
      ) : clients.length === 0 ? (
        loading ? <Chargement /> : (
          <div className={EMPTY}>
            <Users className="w-10 h-10 opacity-30" />
            <p className="font-semibold">Aucun client trouvé</p>
            {!query && filtre === "tous" && <button type="button" onClick={() => setModal({})} className={SECONDARY}>Ajouter le premier client</button>}
          </div>
        )
      ) : (
        <div className="space-y-4">
          <div inert={loading} aria-busy={loading} className={`transition-opacity ${loading ? "opacity-50" : ""}`}>
            {/* ── Phones and tablets ── */}
            <div className="lg:hidden grid md:grid-cols-2 gap-2">
              {clients.map(c => (
                <div key={c.id} onClick={() => router.push(`/admin/boutique-clients/${c.id}`)} className={`${CARD} min-w-0 p-3.5 cursor-pointer active:bg-slate-50`}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 leading-snug">{name(c)}</span>
                    <span className={`shrink-0 text-lg font-bold tabular-nums ${couleur(c)}`}>{montant(c)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 text-sm text-slate-600 break-words">
                      {[c.telephone, c.localisation, c.type_client === "professionnel" && TYPES.professionnel].filter(Boolean).join(" · ")}
                    </span>
                    <span className="shrink-0 -mr-2 -mb-1.5">{actions(c)}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* ── Desktop ── */}
            <div className={`hidden lg:block ${CARD} overflow-x-auto`}>
              <table className="w-full text-sm">
                <thead className={THEAD}>
                  <tr>
                    <th scope="col" className={TH}>Client</th>
                    <th scope="col" className={TH}>Contact</th>
                    <th scope="col" className={TH}>Localisation</th>
                    <th scope="col" className={TH_END}>{ventes ? "Total des ventes" : "Solde"}</th>
                    <th scope="col" className={TH_END}>Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {clients.map(c => (
                    <tr key={c.id} onClick={() => router.push(`/admin/boutique-clients/${c.id}`)} className="cursor-pointer hover:bg-slate-50 transition-colors">
                      <td className={TD}>{name(c)}<p className="mt-0.5 text-[13px] text-slate-600">{TYPES[c.type_client] ?? c.type_client}</p></td>
                      <td className={`${TD} whitespace-nowrap text-slate-700`}>{c.telephone || "—"}</td>
                      <td className={`${TD} text-slate-600`}>{c.localisation || "—"}</td>
                      <td className={`${TD} text-right font-bold tabular-nums whitespace-nowrap ${couleur(c)}`}>{montant(c)}</td>
                      <td className="px-2 py-2">{actions(c)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <Pagination offset={(page - 1) * LIMIT} limit={LIMIT} total={total} label="clients" loading={loading} onChange={off => setPage(off / LIMIT + 1)} />
        </div>
      )}

      {modal !== false && <ClientFormModal client={modal} onClose={() => setModal(false)} onSaved={refresh} />}
      {toDelete && (
        <Confirmation title="Supprimer ce client ?" subtitle={toDelete.nom} message="Cette action est irréversible."
          actionLabel="Supprimer" danger onConfirm={() => remove(toDelete)} onClose={() => setToDelete(null)} />
      )}
    </div>
  );
}
