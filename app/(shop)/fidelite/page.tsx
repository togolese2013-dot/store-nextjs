import type { Metadata } from "next";
import Link from "next/link";
import { formatPoints, FRANCS_PAR_POINT, pointsGagnes, POINTS_MINIMUM, VALEUR_POINT, valeurPoints } from "@/lib/clients-regles";
import { formatPrice } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Programme Fidélité",
  description: "Vos achats en boutique et sur le site vous font gagner des points, à utiliser en réduction.",
};

const EXEMPLE = 10_000;

const ETAPES = [
  { titre: "Achetez",  texte: `${FRANCS_PAR_POINT} F payés vous donnent 1 point, en boutique ou sur le site.` },
  { titre: "Cumulez",  texte: `1 point vaut ${VALEUR_POINT} F de réduction.` },
  { titre: "Profitez", texte: `Dès ${POINTS_MINIMUM} points, utilisez-les en boutique.` },
];

export default function FidelitePage() {
  const points = pointsGagnes(EXEMPLE);
  return (
    <div className="min-h-screen bg-slate-50">
      <div className="max-w-xl mx-auto px-4 sm:px-6 py-8 space-y-3 text-sm">
        <h1 className="px-5 py-8 rounded-[12px] bg-emerald-800 text-white text-center text-2xl font-bold leading-tight text-balance">Vos achats vous font gagner des réductions</h1>
        <ol className="px-5 rounded-[12px] bg-white shadow-sm divide-y divide-slate-100">
          {ETAPES.map(e => (
            <li key={e.titre} className="py-4"><b className="block font-bold text-slate-900">{e.titre}</b><span className="text-slate-600">{e.texte}</span></li>
          ))}
        </ol>
        <p className="px-4 py-3 rounded-[10px] bg-emerald-100 text-emerald-800">
          Pour {formatPrice(EXEMPLE)} d&apos;achats, vous gagnez <b>{formatPoints(points)}, soit {formatPrice(valeurPoints(points))}</b>.
        </p>
        <section className="p-5 rounded-[12px] bg-white shadow-sm">
          <h2 className="font-bold text-slate-900">Connaître votre solde</h2>
          <p className="mt-1 text-slate-600">Donnez votre numéro en boutique, nous vous répondons tout de suite.</p>
        </section>
        <p className="pt-2 text-center"><Link href="/products" className="font-semibold text-emerald-800 hover:underline">Continuer mes achats</Link></p>
      </div>
    </div>
  );
}
