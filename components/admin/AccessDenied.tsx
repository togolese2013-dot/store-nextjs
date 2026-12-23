/** Shown instead of a page the signed-in account may not open. */
export default function AccessDenied({ title, permission }: { title: string; permission: string | null }) {
  return (
    <div className="space-y-5">
      <h1 className="text-xl font-bold text-slate-900">{title}</h1>
      <p className="text-sm text-slate-600">
        {permission
          ? <>Vous n&apos;avez pas accès à cette page. Demandez le droit « {permission} » à un administrateur.</>
          : <>Cette page est réservée à l&apos;administrateur.</>}
      </p>
    </div>
  );
}
