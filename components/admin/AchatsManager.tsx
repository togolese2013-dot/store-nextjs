"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Clock, Eye, PackageCheck, Pencil, ShoppingCart, Trash2, Truck } from "lucide-react";
import type { Achat, Fournisseur } from "@/lib/admin-db";
import { sendJson } from "@/lib/send-json";
import { formatPrice } from "@/lib/utils";
import { AchatDetail, AchatForm, TRANSPORTS, frDay, statutAchat, type AchatProduct } from "@/components/admin/AchatWindows";
import { Confirmation, Erreur, Flash } from "@/components/admin/Fenetre";
import PageHeader from "@/components/admin/PageHeader";
import Pagination from "@/components/admin/Pagination";
import RowMenu, { ICON_BUTTON } from "@/components/admin/RowMenu";
import { Carte } from "@/components/admin/VentesStats";
import { Tag } from "@/components/admin/VentesTable";
import { CARD, EMPTY, TD, TH, TH_END, THEAD } from "@/components/admin/ui";

interface Props {
  /** null when the list could not be read */
  achats:       Achat[] | null;
  total:        number;
  stats:        { total: number; en_attente: number; recu: number; montant_total: number };
  fournisseurs: Fournisseur[];
  products:     AchatProduct[];
  page:         number;
  limit:        number;
}

type Window = { kind: "view" | "edit" | "receive" | "delete"; achat: Achat } | { kind: "new" };

export default function AchatsManager({ achats, total, stats, fournisseurs, products, page, limit }: Props) {
  const router = useRouter();
  const [loading, startTransition] = useTransition();
  const [window, setWindow] = useState<Window | null>(null);
  const [flash,  setFlash]  = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const close = () => setWindow(null);
  function saved(message: string) {
    close(); setFlash(message);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setFlash(""), 3500);
    startTransition(() => router.refresh());
  }

  const montant = (a: Achat) => formatPrice(Number(a.montant_total));
  const transport = (a: Achat) => (a.transport && TRANSPORTS[a.transport]) || "";
  const actions = (a: Achat) => (
    <div className="flex items-center justify-end gap-0.5">
      <button type="button" onClick={() => setWindow({ kind: "view", achat: a })} aria-label={`Voir ${a.reference}`} title="Voir" className={ICON_BUTTON}><Eye className="w-4 h-4" /></button>
      <RowMenu name={a.reference} overline={a.reference} title={a.fournisseur_nom ?? "Sans fournisseur"} amount={montant(a)} actions={[
        ...(a.statut === "en_attente" ? [{ label: "Valider la réception", icon: PackageCheck, run: () => setWindow({ kind: "receive", achat: a }) }] : []),
        { label: "Modifier", icon: Pencil, run: () => setWindow({ kind: "edit", achat: a }) },
        { label: "Supprimer", icon: Trash2, run: () => setWindow({ kind: "delete", achat: a }), danger: true },
      ]} />
    </div>
  );

  return (
    <div className="space-y-5">
      <Flash message={flash} />
      <PageHeader title="Achats" ctaLabel="Nouvel achat" onCtaClick={() => setWindow({ kind: "new" })} />

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2 sm:gap-3">
        <div className="bg-emerald-800 text-white rounded-[12px] p-4 sm:p-5">
          <p className="text-sm text-emerald-100">Total des achats</p>
          <p className="mt-0.5 text-3xl font-bold tabular-nums whitespace-nowrap">{formatPrice(Number(stats.montant_total))}</p>
        </div>
        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          <Carte title="Achats" icon={ShoppingCart} value={String(stats.total)}>{null}</Carte>
          <Carte title="En attente" icon={Clock} value={String(stats.en_attente)} color={stats.en_attente > 0 ? "text-amber-800" : undefined}>{null}</Carte>
          <Carte title="Reçus" icon={CheckCircle2} value={String(stats.recu)}>{null}</Carte>
        </div>
      </div>

      {!achats ? <Erreur message="Les achats n'ont pas pu être chargés." onRetry={() => startTransition(() => router.refresh())} />
        : achats.length === 0 ? <div className={EMPTY}><Truck className="w-10 h-10 opacity-30" /><p className="font-semibold">Aucun achat</p></div>
        : (
          <div inert={loading} aria-busy={loading} className={`transition-opacity ${loading ? "opacity-50" : ""}`}>
            {/* ── Phones and tablets ── */}
            <div className="lg:hidden grid md:grid-cols-2 gap-2">
              {achats.map(a => (
                <div key={a.id} className={`min-w-0 ${CARD} p-3.5`}>
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-600"><span className="min-w-0 break-words">{[frDay(a.date_achat), a.reference].join(" · ")}</span><Tag {...statutAchat(a.statut)} /></div>
                  <div className="mt-2 flex items-baseline justify-between gap-3">
                    <span className="min-w-0 break-words leading-snug font-semibold text-slate-900">{a.fournisseur_nom ?? "Sans fournisseur"}</span>
                    <span className="shrink-0 text-lg font-bold text-slate-900 tabular-nums">{montant(a)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 -mr-2 -mb-1.5"><span className="text-xs text-slate-600">{transport(a)}</span>{actions(a)}</div>
                </div>
              ))}
            </div>

            {/* ── Desktop ── */}
            <div className={`hidden lg:block ${CARD} overflow-x-auto`}>
              <table className="w-full text-sm">
                <thead className={THEAD}>
                  <tr>
                    <th scope="col" className={TH}>Date</th><th scope="col" className={TH}>Référence</th><th scope="col" className={TH}>Fournisseur</th>
                    <th scope="col" className={TH_END}>Montant</th><th scope="col" className={TH}>Statut</th><th scope="col" className={TH_END}>Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {achats.map(a => (
                    <tr key={a.id} className="hover:bg-slate-50 transition-colors">
                      <td className={`${TD} font-medium text-slate-900 whitespace-nowrap`}>{frDay(a.date_achat)}</td>
                      <td className={TD}><p className="text-slate-900">{a.reference}</p><p className="text-[13px] text-slate-600">{transport(a)}</p></td>
                      <td className={`${TD} font-semibold text-slate-900 break-words`}>{a.fournisseur_nom ?? "—"}</td>
                      <td className={`${TD} text-right font-bold text-slate-900 tabular-nums whitespace-nowrap`}>{montant(a)}</td>
                      <td className={TD}><Tag {...statutAchat(a.statut)} /></td>
                      <td className="px-2 py-2">{actions(a)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

      <Pagination offset={(page - 1) * limit} limit={limit} total={total} label="achats" loading={loading}
        onChange={offset => startTransition(() => router.push(`/admin/achats?page=${offset / limit + 1}`, { scroll: false }))} />

      {window?.kind === "view" && <AchatDetail achat={window.achat} onClose={close} />}
      {(window?.kind === "new" || window?.kind === "edit") && (
        <AchatForm achat={window.kind === "edit" ? window.achat : null} fournisseurs={fournisseurs} products={products} onClose={close} onSaved={() => saved("Achat enregistré ✓")} />
      )}
      {window?.kind === "receive" && (
        <Confirmation title="Valider la réception" subtitle={window.achat.reference} message="Les quantités sont ajoutées au stock du magasin." actionLabel="Valider" onClose={close}
          onConfirm={async () => {
            const { error } = await sendJson(`/api/admin/achats/${window.achat.id}`, "PATCH", { action: "recevoir" });
            if (error) return error;
            saved("Achat reçu, stock mis à jour ✓");
            return null;
          }} />
      )}
      {window?.kind === "delete" && (
        <Confirmation title="Supprimer l'achat" subtitle={window.achat.reference} actionLabel="Supprimer" danger onClose={close}
          message={window.achat.statut === "recu" ? "Le stock déjà reçu ne change pas. L'achat ne pourra pas être récupéré." : "Il ne pourra pas être récupéré."}
          onConfirm={async () => {
            const { error } = await sendJson(`/api/admin/achats/${window.achat.id}`, "DELETE");
            if (error) return error;
            saved("Achat supprimé ✓");
            return null;
          }} />
      )}
    </div>
  );
}
