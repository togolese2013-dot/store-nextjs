import { getAdminSession } from "@/lib/auth";
import { getAdminById, getUtilisateurById } from "@/lib/admin-db";
import type { AdminPermissions } from "@/lib/admin-permissions";
import { ADMIN_MODULES, getAccessibleModules, type ModuleKey } from "@/lib/admin-permissions";
import { canOpenPage } from "@/lib/admin-access";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import LogoutButton from "@/components/admin/LogoutButton";
import WorkspaceArt, { type WorkspaceKey } from "@/components/admin/WorkspaceArt";

export const metadata = { title: "Accueil Admin" };

interface Workspace {
  key:   WorkspaceKey;
  label: string;
  desc:  string;
  href:  string;
  /** Card colour, and the text colour that reads on it */
  color: string;
  ink:   string;
}

const ALL_MODULES: Workspace[] = [
  { key: "magasin",  label: "Magasin",  desc: "Produits, stock et achats", href: "/admin/products", color: "#14532D", ink: "#FFFFFF" },
  { key: "boutique", label: "Boutique", desc: "Ventes, caisse et clients", href: "/admin/ventes",   color: "#FBB434", ink: "#2A1800" },
  { key: "store",    label: "Store",    desc: "Commandes en ligne",        href: "/admin/store",    color: "#8FDDB8", ink: "#06291F" },
  { key: "crm",      label: "CRM",      desc: "Clients et messages",       href: "/admin/crm",      color: "#3B3FA8", ink: "#FFFFFF" },
  { key: "admin",    label: "Admin",    desc: "Réglages et rapports",      href: "/admin/config",   color: "#CDBDF5", ink: "#23124F" },
];

// Not a module: a page of its own, shown to whoever may open it
const ASSISTANT: Workspace = {
  key: "assistant", label: "Assistant IA", desc: "Résumé et conseils", href: "/admin/assistant", color: "#141A1F", ink: "#FFFFFF",
};

/** Italic serif of the title. Loaded at run time: next/font breaks the build when Google answers badly. */
const TITLE_FONT_URL = "https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@1&display=swap";

export default async function AdminHomePage() {
  const session = await getAdminSession();

  let role        = session?.role ?? "";
  let permissions: AdminPermissions | null = session?.permissions ?? null;

  if (session && role === "staff") {
    // Team member — always resolve permissions from DB (JWT may be stale)
    try {
      const dbMember = await getUtilisateurById(Number(session.id));
      if (dbMember?.permissions) {
        try { permissions = JSON.parse(dbMember.permissions) as AdminPermissions; } catch { /* ignore */ }
      } else {
        permissions = null;
      }
    } catch { /* ignore */ }
  } else if (session && role !== "super_admin") {
    // Admin user — JWT role may be stale, resolve from admin_users DB
    try {
      const dbUser = await getAdminById(Number(session.id));
      if (dbUser) {
        role = dbUser.role;
        if (dbUser.permissions) {
          try { permissions = JSON.parse(dbUser.permissions) as AdminPermissions; } catch { /* ignore */ }
        }
      } else {
        role = "super_admin";
      }
    } catch {
      role = "super_admin";
    }
  }

  const accessible = session
    ? new Set(getAccessibleModules(role, permissions))
    : new Set<string>();

  // A card opens its usual page, or the first one of the module this account may open
  const account = { role, permissions };
  const MODULES = ALL_MODULES.filter(m => accessible.has(m.key)).map(m => {
    if (canOpenPage(account, m.href)) return m;
    const allowed = permissions?.[m.key as ModuleKey];
    const first   = ADMIN_MODULES[m.key as ModuleKey].pages.find(({ id }) =>
      Array.isArray(allowed) && allowed.includes(id) && canOpenPage(account, `/admin/${id}`));
    return first ? { ...m, href: `/admin/${first.id}` } : m;
  });
  if (session && canOpenPage(account, ASSISTANT.href)) MODULES.push(ASSISTANT);

  return (
    <div className="fixed inset-0 bg-[#E9EEEB] sm:bg-white overflow-y-auto">
      <link rel="stylesheet" href={TITLE_FONT_URL} precedence="default" />

      <main className="max-w-[1160px] mx-auto px-5 sm:px-8 pt-8 sm:pt-14 pb-7 sm:pb-10">
        <h1
          style={{ fontFamily: '"Instrument Serif", Georgia, "Times New Roman", serif', letterSpacing: "0", wordSpacing: "0.06em" }}
          className="font-normal italic text-[30px] sm:text-[56px] leading-[1.1] text-[#10201A] mb-5 sm:mb-8"
        >
          Que souhaitez-vous gérer&nbsp;?
        </h1>

        {MODULES.length === 0 ? (
          <div className="text-center py-16 text-slate-600">
            <p className="text-lg font-semibold mb-2">Aucun accès configuré</p>
            <p className="text-sm">Contactez votre administrateur pour obtenir des permissions.</p>
          </div>
        ) : (
          // Phone: a list of white rows. From sm: large cards in the colour of the workspace.
          <nav aria-label="Espaces de travail" className="grid gap-2.5 sm:gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {MODULES.map(({ key, label, desc, href, color, ink }) => (
              <Link
                key={key}
                href={href}
                style={{ "--card": color, "--ink": ink } as React.CSSProperties}
                className="flex items-center gap-3 p-2.5 rounded-[16px] bg-white text-[#10201A] transition-shadow
                  sm:flex-col sm:items-stretch sm:justify-between sm:gap-3 sm:min-h-[280px] sm:p-6 sm:rounded-[24px]
                  sm:bg-[var(--card)] sm:text-[var(--ink)] sm:hover:shadow-xl
                  focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#10201A]"
              >
                <span className="flex items-center justify-center shrink-0 w-[88px] h-[84px] rounded-[10px] bg-[var(--card)]
                  sm:order-last sm:self-end sm:w-auto sm:h-auto sm:bg-transparent">
                  <WorkspaceArt name={key} className="w-[68px] sm:w-[168px] h-auto" />
                </span>
                <span className="flex-1 sm:flex-none min-w-0">
                  <span className="block font-display font-bold text-xl sm:text-[32px] leading-[1.1] tracking-tight">{label}</span>
                  <span className="block mt-1 sm:mt-1.5 text-[13px] sm:text-base leading-snug text-[#53645C] sm:text-inherit">{desc}</span>
                </span>
                <ChevronRight className="w-5 h-5 shrink-0 text-[#53645C] sm:hidden" aria-hidden="true" />
              </Link>
            ))}
          </nav>
        )}

        {session && (
          <div className="mt-5 sm:mt-8 flex flex-wrap items-center justify-center gap-x-2">
            <span className="text-sm text-[#53645C]">Connecté&nbsp;: {session.nom}</span>
            <Link href="/admin/compte" className="h-11 px-3 inline-flex items-center rounded-[10px] text-sm font-semibold text-emerald-800 hover:bg-emerald-50 transition-colors">Mon compte</Link>
            <LogoutButton />
          </div>
        )}
      </main>
    </div>
  );
}
