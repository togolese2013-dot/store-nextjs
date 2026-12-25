import Link from "next/link";
import { AlertTriangle, CalendarRange, ChevronRight, Package, ShoppingCart, TrendingDown, TrendingUp } from "lucide-react";
import { evolution, resumeCalcule, type AssistantData, type ResumeIA } from "@/lib/assistant";
import type { Fourchette, PrevisionVentes } from "@/lib/prevision-ventes";
import { formatPrice } from "@/lib/utils";
import QuestionsAssistant from "@/components/admin/QuestionsAssistant";

const MAX_LINES = 8;

const FOCUS = "focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600";

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
const jours = (n: number) => n === 0 ? "moins d'un jour" : count(n, "jour");

function Section({ icon: Icon, title, summary, children }: {
  icon: React.ElementType; title: string; summary: string; children: React.ReactNode;
}) {
  return (
    <details className="group border-t border-slate-100 first:border-t-0">
      <summary className={`flex items-center gap-3 p-4 cursor-pointer list-none [&::-webkit-details-marker]:hidden rounded-[12px] ${FOCUS}`}>
        <Icon aria-hidden="true" className="w-5 h-5 shrink-0 text-slate-500" />
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold text-slate-900">{title}</span>
          <span className="block text-sm text-slate-500">{summary}</span>
        </span>
        <ChevronRight aria-hidden="true" className="w-5 h-5 shrink-0 text-slate-400 transition-transform group-open:rotate-90" />
      </summary>
      <div className="px-4 pb-4 sm:pl-12 space-y-4">{children}</div>
    </details>
  );
}

interface Line { key: string | number; title: string; detail: string; href?: string }

function Lines({ title, lines, more }: { title?: string; lines: Line[]; more?: React.ReactNode }) {
  if (!lines.length) return null;
  return (
    <div>
      {title && <p className="text-xs font-semibold text-slate-500">{title}</p>}
      <ul>
        {lines.slice(0, MAX_LINES).map(l => (
          <li key={l.key} className="py-2 border-b border-slate-100 text-sm">
            {l.href
              ? <Link href={l.href} className={`font-medium text-slate-900 underline-offset-2 hover:underline rounded-[4px] ${FOCUS}`}>{l.title}</Link>
              : <span className="font-medium text-slate-900">{l.title}</span>}
            <span className="block text-slate-500">{l.detail}</span>
          </li>
        ))}
      </ul>
      {(lines.length > MAX_LINES || more) && (
        <p className="pt-2 text-sm text-slate-500">
          {lines.length > MAX_LINES && <>et {count(lines.length - MAX_LINES, "autre")} </>}
          {more}
        </p>
      )}
    </div>
  );
}

const more = (href: string, label: string) => (
  <Link href={href} className={`text-emerald-800 underline underline-offset-2 rounded-[4px] ${FOCUS}`}>{label}</Link>
);

function tendance(d: AssistantData): string {
  const ca = evolution(d.ventes.ca, d.ventes_avant.ca);
  if (ca === null) return `${formatPrice(d.ventes.ca)} sur 30 jours`;
  return ca === 0 ? "Stables sur 30 jours" : `En ${ca > 0 ? "hausse" : "baisse"} de ${Math.abs(ca)} % sur 30 jours`;
}

const entre = (f: Fourchette) => `Entre ${formatPrice(f.bas)} et ${formatPrice(f.haut)}`;

function Prevision({ p }: { p: PrevisionVentes }) {
  const lignes: Line[] = [
    ...(p.mois ? [{ key: "mois", title: formatPrice(p.mois.prevu), detail: `À la fin du mois. ${entre(p.mois)}. Déjà vendu : ${formatPrice(p.mois.realise)}` }] : []),
    ...(p.trente ? [{ key: "trente", title: formatPrice(p.trente.prevu), detail: `Sur les 30 prochains jours. ${entre(p.trente)}` }] : []),
    { key: "dernier", title: formatPrice(p.mois_dernier), detail: "Vendu le mois dernier" },
  ];
  return (
    <Section icon={CalendarRange} title="Prévision" summary={p.mois ? `${formatPrice(p.mois.prevu)} à la fin du mois` : "Pas encore assez de ventes"}>
      <Lines lines={lignes} />
      <p className="text-xs text-slate-500">
        {p.mois || p.trente
          ? `Moyenne des mêmes jours de la semaine sur 8 semaines. ${p.ecart !== null ? `Refaite sur le passé (${p.essais} fois), cette méthode s'est trompée de ${p.ecart} % en général sur 30 jours.` : "Historique trop court pour mesurer l'erreur sur 30 jours."}`
          : `${count(p.jours, "jour")} d'historique : il en faut environ 4 mois pour prévoir et mesurer l'erreur.`}
      </p>
    </Section>
  );
}

export default function AssistantManager({ data: d, resume, prevision }: { data: AssistantData; resume: ResumeIA | null; prevision: PrevisionVentes }) {
  const stock = [
    d.acheter.length    && `${d.acheter.length} à racheter`,
    d.transferer.length && `${d.transferer.length} à transférer du magasin`,
  ].filter(Boolean).join(", ");
  const enBaisse = d.ventes.ca < d.ventes_avant.ca;

  const comparaison: Line[] = [
    { key: "ca",     title: formatPrice(d.ventes.ca),                detail: `Montant vendu, contre ${formatPrice(d.ventes_avant.ca)} les 30 jours d'avant` },
    { key: "nombre", title: count(d.ventes.nombre, "vente"),         detail: `Contre ${d.ventes_avant.nombre} les 30 jours d'avant` },
    { key: "panier", title: formatPrice(d.ventes.panier),            detail: `Panier moyen, contre ${formatPrice(d.ventes_avant.panier)} les 30 jours d'avant` },
  ];
  const variation = (v: AssistantData["hausses"][number]): Line =>
    ({ key: v.nom, title: v.nom, detail: `${formatPrice(v.maintenant)}, contre ${formatPrice(v.avant)}` });

  return (
    <>
      <div className="bg-emerald-800 text-white rounded-[12px] p-4 sm:p-5">
        <p className="text-sm text-emerald-100">{resume && !resume.aujourdhui ? "Résumé d'hier soir" : "Résumé du jour"}</p>
        <p className="mt-1.5 text-base font-semibold leading-relaxed">{resume?.resume ?? resumeCalcule(d)}</p>
      </div>

      <QuestionsAssistant />

      <div className="bg-white rounded-[12px] shadow-sm">
        <Prevision p={prevision} />

        <Section icon={Package} title="Stock" summary={stock || "Rien d'urgent"}>
          <Lines title="Bientôt épuisés, magasin compris" lines={d.acheter.map(p => (
            { key: p.produit_id, title: p.nom, detail: `Reste ${jours(p.jours)} de stock`, href: `/admin/products/${p.produit_id}` }))} />
          <Lines title="À transférer du magasin" lines={d.transferer.map(p => (
            { key: p.produit_id, title: p.nom, detail: `Transférer ${p.quantite} · reste ${jours(p.jours)} en boutique`, href: `/admin/products/${p.produit_id}` }))} />
          <p className="text-xs text-slate-500">
            Calculé sur les ventes des 90 derniers jours.
            {d.sans_prevision > 0 && ` ${count(d.sans_prevision, "produit vendu", "produits vendus")} une seule fois : pas assez de ventes pour prévoir.`}
          </p>
        </Section>

        <Section icon={AlertTriangle} title="Anomalies" summary={d.anomalies.length ? `${d.anomalies.length} à vérifier` : "Rien à signaler"}>
          <Lines lines={d.anomalies.map((a, i) => ({ key: i, title: a.titre, detail: a.detail, href: a.href }))} />
          <p className="text-xs text-slate-500">Surveillés : ventes en double et remises de plus de 20 % sur 30 jours, stocks négatifs.</p>
        </Section>

        <Section icon={ShoppingCart} title="Commandes" summary={
          [d.acheter.length && `${count(d.acheter.length, "produit")} à commander`, d.impayes.length && `${count(d.impayes.length, "vente")} à encaisser`]
            .filter(Boolean).join(", ") || "Rien à commander ni à encaisser"}>
          <Lines title="À commander, pour 60 jours de vente" more={more("/admin/achats", "Ouvrir les achats")} lines={d.acheter.map(p => (
            { key: p.produit_id, title: p.nom, detail: `Quantité conseillée : ${p.quantite} · ${count(p.vendus, "vendu")} en 90 jours`, href: `/admin/products/${p.produit_id}` }))} />
          <Lines title={`À encaisser : ${formatPrice(d.du)}`} more={more("/admin/creances", "Ouvrir les créances")} lines={d.impayes.map(i => (
            { key: i.id, title: i.client || i.reference, detail: `${formatPrice(i.reste)} · vente ${i.age === 0 ? "du jour" : `d'il y a ${jours(i.age)}`}`, href: `/admin/ventes/${i.id}` }))} />
        </Section>

        <Section icon={enBaisse ? TrendingDown : TrendingUp} title="Ventes" summary={tendance(d)}>
          {resume && <p className="text-sm text-slate-700">{resume.ventes}</p>}
          <Lines lines={comparaison} />
          <Lines title="Produits en hausse" lines={d.hausses.map(variation)} />
          <Lines title="Produits en baisse" lines={d.baisses.map(variation)} more={more("/admin/tendances", "Ouvrir les tendances")} />
        </Section>
      </div>
    </>
  );
}
