"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AdminMenuButton, AdminMenuContext } from "@/components/admin/AdminMenuContext";
import AdminSidebar, { getActiveModule } from "./AdminSidebar";
import OrderNotifier from "./OrderNotifier";
import MessageNotifier from "./MessageNotifier";
import NotificationObjectif from "./NotificationObjectif";
import RemisesAValider from "./RemisesAValider";
import VentesHorsLigne from "./VentesHorsLigne";
import { AdminSSEProvider, useAdminSSE } from "./useAdminSSE";

import { compteAppareil, suivreClics, verifierAppareil } from "@/lib/notifications-appareil";
import { canOpenPage, isAllowed } from "@/lib/admin-access";
import type { AdminPermissions } from "@/lib/admin-permissions";

interface Props {
  id:          number;
  nom:         string;
  role:        string;
  poste:       string | null;
  permissions: AdminPermissions | null;
  children:    React.ReactNode;
}

/* ── Inner shell — consumes SSE context ─────────────────────────────────── */
function AdminShellContent({ id, nom, role, poste, permissions, children }: Props) {
  const pathname    = usePathname();
  const router      = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const openMenu    = useCallback(() => setMobileOpen(true), []);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { subscribe } = useAdminSSE();

  useEffect(() => {
    fetch("/api/admin/auth/refresh", { method: "POST", credentials: "include" }).catch(() => {});
  }, []);
  useEffect(() => { verifierAppareil(compteAppareil(role, id)); }, [role, id]);
  useEffect(() => suivreClics(page => router.push(page)), [router]);

  useEffect(() => {
    return subscribe((event) => {
      if (event.type === "connected" || event.type === "reconnect" || event.type === "message" || event.type === "remise") return;
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        // Skip if user is actively typing in an input or textarea
        const active = document.activeElement;
        if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return;
        router.refresh();
      }, 3_000);
    });
  }, [subscribe, router]);

  const ADMIN_ZONE = ["/admin/config", "/admin/settings", "/admin/users", "/admin/rapports", "/admin/tendances"];
  const STORE_EXCEPTIONS = ["/admin/settings/delivery", "/admin/settings/payment", "/admin/store"];
  const isAdminZone = pathname === "/admin" || pathname === "/admin/compte" || ADMIN_ZONE.some(p =>
    (pathname === p || pathname.startsWith(p + "/")) &&
    !STORE_EXCEPTIONS.some(s => pathname.startsWith(s))
  );

  const remises = isAllowed({ role, permissions }, "admins") && <RemisesAValider />;

  if (isAdminZone) return <>{children}{remises}</>;

  return (
    <div className="min-h-screen bg-slate-50 overflow-x-hidden">
      <AdminSidebar
        nom={nom}
        role={role}
        poste={poste}
        permissions={permissions}
        mobileOpen={mobileOpen}
        setMobileOpen={setMobileOpen}
      />
      <div className="lg:pl-60 xl:pl-64 min-w-0">
        <main className="group/page min-h-screen p-4 sm:p-6 lg:p-8 min-w-0 overflow-x-hidden">
          <AdminMenuContext.Provider value={openMenu}>
            {/* Pages with a PageHeader show the button beside their title */}
            <div className="lg:hidden mb-4 group-has-[[data-page-header]]/page:hidden">
              <AdminMenuButton />
            </div>
            <VentesHorsLigne vendeur={`${role === "staff" ? "staff" : "admin"}_${id}`} canSell={isAllowed({ role, permissions }, ["boutique:create_vente"])} />
            {children}
          </AdminMenuContext.Provider>
        </main>
      </div>
      <OrderNotifier />
      <MessageNotifier />
      {remises}
    </div>
  );
}

/* ── Public export — provides SSE context then renders shell ─────────────── */
export default function AdminShell(props: Props) {
  const pathname = usePathname();
  // Someone still signed in can open the login page: no menu, no notifications there
  if (pathname === "/admin/login") return <>{props.children}</>;

  return (
    <AdminSSEProvider>
      <AdminShellContent {...props} />
      {getActiveModule(pathname) === "boutique" && (
        <NotificationObjectif compte={`${props.role === "staff" ? "staff" : "admin"}_${props.id}`} canOpen={canOpenPage(props, "/admin/objectifs")} />
      )}
    </AdminSSEProvider>
  );
}
