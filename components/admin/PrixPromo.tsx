import { formatPrice } from "@/lib/utils";

/** A price, with the normal one struck through when the article is on promotion. */
export default function PrixPromo({ prix, normal, tag = false }: { prix: number; normal: number; tag?: boolean }) {
  if (prix >= normal) return <>{formatPrice(prix)}</>;
  return (
    <>
      <b className="font-bold text-emerald-700">{formatPrice(prix)}</b>{" "}
      <s className="text-slate-500"><span className="sr-only">au lieu de </span>{formatPrice(normal)}</s>
      {tag && <> <span className="inline-block px-1.5 py-0.5 rounded-[6px] bg-emerald-100 text-emerald-800 text-[11px] font-semibold leading-none">Promo</span></>}
    </>
  );
}
