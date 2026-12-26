"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity, Archive, BarChart2, BellRing, Boxes, Building2, Check, CheckCircle2, ChevronsUpDown, CircleUser, Clock, CreditCard,
  DollarSign, FilePlus, FileText, FolderOpen, Gift, Globe, HandCoins, History, Image,
  LayoutGrid, Link2, LogOut, Mail, MapPin, Megaphone, MessageCircle, MoreVertical,
  Package, PackageSearch, Palette, PieChart, Settings, Share2, ShieldCheck, ShoppingCart,
  Sparkles, Star, Store, Tag, Target, Ticket, TrendingUp, Truck, UserCheck, Users,
  Warehouse, X,
} from "lucide-react";
import { InstallerMenu } from "@/components/admin/InstallerApp";
import { mettreEnPause } from "@/lib/notifications-appareil";
import { effacerPage } from "@/lib/page-hors-ligne";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AdminPermissions, ModuleKey } from "@/lib/admin-permissions";
import { hasCaisse } from "@/lib/caisse-acces";
import { hasPageAccess } from "@/lib/admin-permissions";
import { canOpenPage } from "@/lib/admin-access";

/** `right`: page whose right opens this one, when it has none of its own */
type NavItem = { label: string; href: string; icon: React.ElementType; right?: string };

const MODULES: Record<ModuleKey, { label: string; icon: React.ElementType; groups: { label: string; items: NavItem[] }[] }> = {
  magasin: {
    label: "Magasin",
    icon:  Package,
    groups: [
      { label: "Produits", items: [
        { label: "Tous les produits", href: "/admin/products", icon: Package },
        { label: "Catégories", href: "/admin/categories", icon: FolderOpen },
        { label: "Produits externes", href: "/admin/entrepots", icon: PackageSearch },
      ] },
      { label: "Stock", items: [
        { label: "Suivi de stock", href: "/admin/stock", icon: Warehouse },
        { label: "Approbations", href: "/admin/stock/pending", icon: CheckCircle2 },
        { label: "Écarts de stock", href: "/admin/stock/ecarts", icon: Activity },
      ] },
      { label: "Approvisionnement", items: [
        { label: "Fournisseurs", href: "/admin/fournisseurs", icon: Building2 },
        { label: "Achats", href: "/admin/achats", icon: Truck },
      ] },
    ],
  },
  boutique: {
    label: "Boutique",
    icon:  Store,
    groups: [
      { label: "Vendre", items: [
        { label: "Ventes", href: "/admin/ventes", icon: TrendingUp },
        { label: "Proforma", href: "/admin/proforma", icon: FilePlus },
        { label: "Stock boutique", href: "/admin/stock-boutique", icon: Archive },
        { label: "Packs", href: "/admin/packs", icon: Boxes },
        { label: "Objectifs", href: "/admin/objectifs", icon: Target },
        { label: "Présence", href: "/admin/presence", icon: Clock },
        { label: "Commerciaux", href: "/admin/commerciaux", icon: UserCheck },
        // PAUSE LIVRAISON — { label: "Livraisons", href: "/admin/livraisons", icon: Truck },
      ] },
      { label: "Argent", items: [
        { label: "Finance", href: "/admin/finance", icon: DollarSign },
        { label: "Créances", href: "/admin/creances", icon: HandCoins },
        { label: "Statistiques", href: "/admin/boutique-stats", icon: BarChart2 },
      ] },
      { label: "Clients", items: [
        { label: "Clients", href: "/admin/boutique-clients", icon: Users },
        { label: "Segmentation", href: "/admin/boutique-segmentation", icon: PieChart },
        { label: "À relancer", href: "/admin/relances-clients", icon: BellRing, right: "boutique-clients" },
        { label: "WhatsApp", href: "/admin/whatsapp", icon: MessageCircle },
        { label: "Campagnes WA", href: "/admin/whatsapp-campagne", icon: Megaphone },
        { label: "Tombola", href: "/admin/tombola", icon: Ticket },
      ] },
    ],
  },
  store: {
    label: "Store",
    icon:  Globe,
    groups: [
      { label: "Commandes", items: [
        { label: "Dashboard", href: "/admin/store", icon: BarChart2 },
        { label: "Commandes", href: "/admin/orders", icon: ShoppingCart },
        { label: "Paiements échelonnés", href: "/admin/paiements", icon: CreditCard },
        { label: "Vérifications KYC", href: "/admin/verifications", icon: ShieldCheck },
      ] },
      { label: "Promotion", items: [
        { label: "Coupons", href: "/admin/coupons", icon: Tag },
        { label: "Avis clients", href: "/admin/reviews", icon: Star },
        { label: "Parrainage", href: "/admin/parrainage", icon: Link2 },
      ] },
      { label: "Réglages", items: [
        { label: "Zones de livraison", href: "/admin/settings/delivery", icon: MapPin },
        { label: "Paiements config", href: "/admin/settings/payment", icon: CreditCard },
      ] },
    ],
  },
  crm: {
    label: "CRM",
    icon:  Users,
    groups: [
      { label: "Clients", items: [
        { label: "Clients", href: "/admin/crm", icon: Users },
        { label: "Comptes clients", href: "/admin/comptes-clients", icon: UserCheck },
        { label: "Fidélité", href: "/admin/fidelite", icon: Gift },
      ] },
      { label: "Messages", items: [
        { label: "Conversations Séréna", href: "/admin/serena", icon: MessageCircle },
        { label: "Newsletter", href: "/admin/newsletter", icon: Mail },
        { label: "Réseaux Sociaux", href: "/admin/social", icon: Share2 },
      ] },
    ],
  },
  admin: {
    label: "Admin",
    icon:  Settings,
    groups: [
      { label: "Rapports", items: [
        { label: "Analytics site", href: "/admin/analytics", icon: Activity },
        { label: "Rapports", href: "/admin/rapports", icon: FileText },
        { label: "Tendances des ventes", href: "/admin/tendances", icon: BarChart2 },
        { label: "Assistant IA", href: "/admin/assistant", icon: Sparkles },
      ] },
      { label: "Site", items: [
        { label: "Hero & Bannières", href: "/admin/settings/hero", icon: Image },
        { label: "Apparence", href: "/admin/settings/theme", icon: Palette },
        { label: "Domaine & URL", href: "/admin/settings/domain", icon: Link2 },
      ] },
      { label: "Réglages", items: [
        { label: "Réglages généraux", href: "/admin/settings", icon: Settings },
        { label: "WhatsApp API", href: "/admin/settings/whatsapp", icon: MessageCircle },
        { label: "Utilisateurs", href: "/admin/users", icon: Users },
        { label: "Historique", href: "/admin/journal", icon: History },
      ] },
    ],
  },
};

const ROUTE_TO_MODULE: [string, ModuleKey][] = [
  ["/admin/products",              "magasin"],
  ["/admin/stock",                 "magasin"],
  ["/admin/stock/pending",         "magasin"],
  ["/admin/stock/ecarts",          "magasin"],
  ["/admin/categories",            "magasin"],
  ["/admin/fournisseurs",          "magasin"],
  ["/admin/entrepots",             "magasin"],
  ["/admin/achats",                "magasin"],
  ["/admin/boutique-clients",      "boutique"],
  ["/admin/boutique-segmentation", "boutique"],
  ["/admin/relances-clients",      "boutique"],
  ["/admin/livraisons",            "boutique"],
  ["/admin/stock-boutique",        "boutique"],
  ["/admin/ventes",                "boutique"],
  ["/admin/creances",              "boutique"],
  ["/admin/objectifs",             "boutique"],
  ["/admin/packs",                 "boutique"],
  ["/admin/presence",              "boutique"],
  ["/admin/factures",              "boutique"],
  ["/admin/proforma",              "boutique"],
  ["/admin/finance",               "boutique"],
  ["/admin/commerciaux",           "boutique"],
  ["/admin/boutique-stats",        "boutique"],
  ["/admin/whatsapp-campagne",      "boutique"],
  ["/admin/tombola",               "boutique"],
  ["/admin/whatsapp",              "boutique"],
  ["/admin/store",                 "store"],
  ["/admin/orders",                "store"],
  ["/admin/coupons",               "store"],
  ["/admin/reviews",               "store"],
  ["/admin/verifications",         "store"],
  ["/admin/paiements",             "store"],
  ["/admin/settings/delivery",     "store"],
  ["/admin/settings/payment",      "store"],
  ["/admin/settings",              "admin"],
  ["/admin/users",                 "admin"],
  ["/admin/journal",               "admin"],
  ["/admin/rapports",              "admin"],
  ["/admin/tendances",             "admin"],
  ["/admin/analytics",             "admin"],
  ["/admin/assistant",             "admin"],
  ["/admin/social",                "crm"],
  ["/admin/crm",                   "crm"],
  ["/admin/serena",                "crm"],
  ["/admin/fidelite",              "crm"],
  ["/admin/parrainage",            "store"],
  ["/admin/newsletter",            "crm"],
  ["/admin/comptes-clients",       "crm"],
];

export function getActiveModule(pathname: string): ModuleKey | null {
  for (const [prefix, key] of ROUTE_TO_MODULE) {
    // Whole path segments only: "/admin/stock" must not match "/admin/stock-boutique"
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return key;
  }
  return null;
}

// Extract the page ID from an href: "/admin/settings/delivery" → "settings/delivery"
function hrefToPageId(href: string): string {
  return href.replace(/^\/admin\//, "");
}

const ROLE_LABELS: Record<string, string> = { super_admin: "Administrateur", admin: "Administrateur", staff: "Équipe" };

const FOCUS      = "focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400";
const ROW        = `flex items-center gap-3 px-3 rounded-[10px] text-sm transition-colors ${FOCUS}`;
// On the green background
const ROW_IDLE   = "font-medium text-emerald-50 hover:bg-white/10";
const ROW_ACTIVE = "font-semibold bg-white text-emerald-800";
// In the white popovers
const OPTION_IDLE   = "font-medium text-slate-700 hover:bg-slate-100";
const OPTION_ACTIVE = "font-semibold bg-emerald-100 text-emerald-800";
const POPOVER       = "absolute inset-x-0 z-10 bg-white rounded-[12px] shadow-xl p-1.5";

interface ContentProps {
  nom:         string;
  role:        string;
  poste:       string | null;
  permissions: AdminPermissions | null;
  waUnread:    number;
  /** Phone drawer only: closes it */
  onClose?:    () => void;
}

function SidebarContent({ nom, role, poste, permissions, waUnread, onClose }: ContentProps) {
  const pathname  = usePathname();
  const moduleKey = getActiveModule(pathname);
  const [popover, setPopover] = useState<"module" | "account" | null>(null);
  const moduleRef  = useRef<HTMLDivElement>(null);
  const accountRef = useRef<HTMLDivElement>(null);

  // Only what this person may open (super_admin sees everything)
  const allowed = (Object.keys(MODULES) as ModuleKey[]).map(key => ({
    key,
    label:  MODULES[key].label,
    icon:   MODULES[key].icon,
    groups: MODULES[key].groups
      .map(g => ({ ...g, items: g.items
        // The finance page of a team member is their own till
        .map(i => (i.href === "/admin/finance" && role === "staff" ? { ...i, label: "Ma caisse" } : i))
        .filter(i => (i.href === "/admin/finance" && role === "staff" ? hasCaisse(role, permissions) : hasPageAccess(role, permissions, key, i.right ?? hrefToPageId(i.href)))
          && canOpenPage({ role, permissions }, i.href)) }))
      .filter(g => g.items.length > 0),
  })).filter(m => m.groups.length > 0);

  const current = allowed.find(m => m.key === moduleKey);
  const groups  = current?.groups ?? [];
  // The most precise page wins: "/admin/stock/pending" must not light up "/admin/stock" too
  const activeHref = groups.flatMap(g => g.items.map(i => i.href))
    .filter(href => pathname === href || pathname.startsWith(`${href}/`))
    .sort((a, b) => b.length - a.length)[0];

  useEffect(() => {
    if (!popover && !onClose) return;
    const onPointer = (e: PointerEvent) => {
      const box = popover === "module" ? moduleRef : accountRef;
      if (popover && !box.current?.contains(e.target as Node)) setPopover(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (!popover) { onClose?.(); return; }
      (popover === "module" ? moduleRef : accountRef).current?.querySelector("button")?.focus();
      setPopover(null);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [popover, onClose]);

  function leave() {
    setPopover(null);
    onClose?.();
  }

  async function logout() {
    await mettreEnPause(); // while still signed in
    await fetch("/api/admin/auth/logout", { method: "POST" }).catch(() => {});
    await effacerPage();
    window.location.href = "/admin/login";
  }

  const ModuleIcon = current?.icon ?? LayoutGrid;

  return (
    <div className="flex flex-col h-full bg-emerald-800 text-white">
      <div className="p-3 space-y-3">
        <div className="flex items-center gap-1">
          <Link href="/admin" onClick={leave} title="Accueil admin" className={`flex-1 min-w-0 h-11 px-1 flex items-center gap-3 rounded-[10px] ${FOCUS}`}>
            <span aria-hidden="true" className="w-9 h-9 shrink-0 inline-flex items-center justify-center rounded-[10px] bg-white text-sm font-bold text-emerald-800">TS</span>
            <span className="truncate font-semibold text-white">Togolese Shop</span>
          </Link>
          {onClose && (
            <button type="button" onClick={onClose} aria-label="Fermer le menu" className={`w-11 h-11 shrink-0 inline-flex items-center justify-center rounded-[10px] text-white hover:bg-white/10 ${FOCUS}`}>
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        <div className="relative" ref={moduleRef}>
          <button type="button" onClick={() => setPopover(p => p === "module" ? null : "module")} aria-expanded={popover === "module"}
            className={`w-full h-11 px-3 flex items-center gap-3 rounded-[10px] bg-white/15 hover:bg-white/20 text-sm font-semibold text-white transition-colors ${FOCUS}`}>
            <ModuleIcon className="w-[18px] h-[18px] shrink-0" />
            <span className="flex-1 text-left">{current?.label ?? "Choisir un module"}</span>
            <ChevronsUpDown className="w-4 h-4 shrink-0 text-emerald-100" />
          </button>
          {popover === "module" && (
            <div className={`${POPOVER} top-full mt-1.5`}>
              {allowed.map(m => (
                <Link key={m.key} href={m.groups[0].items[0].href} onClick={leave} aria-current={m.key === moduleKey ? "true" : undefined}
                  className={`${ROW} h-11 ${m.key === moduleKey ? OPTION_ACTIVE : OPTION_IDLE}`}>
                  <m.icon className="w-[18px] h-[18px] shrink-0" />
                  <span className="flex-1">{m.label}</span>
                  {m.key === moduleKey && <Check className="w-4 h-4 shrink-0" />}
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      <nav aria-label="Pages" className="flex-1 min-h-0 overflow-y-auto px-3 pb-3 space-y-3">
        {groups.map(g => (
          <div key={g.label}>
            <p className="px-3 pb-1 text-xs font-medium text-emerald-200">{g.label}</p>
            {g.items.map(item => (
              <Link key={item.href} href={item.href} onClick={leave} aria-current={item.href === activeHref ? "page" : undefined}
                className={`${ROW} min-h-10 lg:min-h-9 ${item.href === activeHref ? ROW_ACTIVE : ROW_IDLE}`}>
                <item.icon className="w-[18px] h-[18px] shrink-0" />
                <span className="flex-1 leading-tight">{item.label}</span>
                {item.href === "/admin/whatsapp" && waUnread > 0 && (
                  <span className="min-w-5 h-5 px-1.5 inline-flex items-center justify-center rounded-full bg-red-600 text-white text-[11px] font-bold"
                    aria-label={`${waUnread} messages non lus`}>
                    {waUnread > 99 ? "99+" : waUnread}
                  </span>
                )}
              </Link>
            ))}
          </div>
        ))}
      </nav>

      <div className="relative m-3 mt-0 pt-2 border-t border-white/20" ref={accountRef}>
        <InstallerMenu className={`${ROW} w-full h-11 px-3 text-left ${ROW_IDLE}`} />
        {popover === "account" && (
          <div className={`${POPOVER} bottom-full mb-1.5`}>
            <Link href="/admin/compte" onClick={leave} className={`${ROW} h-11 ${OPTION_IDLE}`}>
              <CircleUser className="w-[18px] h-[18px]" /> Mon compte
            </Link>
            <Link href="/" target="_blank" onClick={leave} className={`${ROW} h-11 ${OPTION_IDLE}`}>
              <Globe className="w-[18px] h-[18px]" /> Voir le site
            </Link>
            <button type="button" onClick={logout} className={`${ROW} w-full h-11 font-medium text-red-700 hover:bg-red-50`}>
              <LogOut className="w-[18px] h-[18px]" /> Déconnexion
            </button>
          </div>
        )}
        <button type="button" onClick={() => setPopover(p => p === "account" ? null : "account")} aria-expanded={popover === "account"}
          aria-label={`Compte de ${nom}`} className={`${ROW} w-full h-[52px] px-2 text-left hover:bg-white/10`}>
          <span className="w-9 h-9 shrink-0 inline-flex items-center justify-center rounded-[10px] bg-white/15 text-xs font-bold text-white">
            {nom.slice(0, 2).toUpperCase()}
          </span>
          <span className="flex-1 min-w-0">
            <span className="block truncate font-semibold text-white">{nom}</span>
            <span className="block truncate text-xs text-emerald-200">{poste || ROLE_LABELS[role] || role}</span>
          </span>
          <MoreVertical className="w-4 h-4 shrink-0 text-emerald-100" />
        </button>
      </div>
    </div>
  );
}

interface Props {
  nom:           string;
  role:          string;
  poste:         string | null;
  permissions:   AdminPermissions | null;
  mobileOpen:    boolean;
  setMobileOpen: (v: boolean) => void;
}

export default function AdminSidebar({ nom, role, poste, permissions, mobileOpen, setMobileOpen }: Props) {
  const [waUnread, setWaUnread] = useState(0);
  const canReadWhatsapp = hasPageAccess(role, permissions, "boutique", "whatsapp");
  useEffect(() => {
    if (!canReadWhatsapp) return;
    async function fetchWaUnread() {
      try {
        const res  = await fetch("/api/admin/whatsapp/threads");
        const data = await res.json();
        const total = (data.threads ?? []).reduce((s: number, t: { unread: number }) => s + (t.unread ?? 0), 0);
        setWaUnread(total);
      } catch { /* ignore */ }
    }
    fetchWaUnread();
    const id = setInterval(fetchWaUnread, 120_000);
    return () => clearInterval(id);
  }, [canReadWhatsapp]);

  const closeDrawer = useCallback(() => setMobileOpen(false), [setMobileOpen]);
  const content     = { nom, role, poste, permissions, waUnread };

  return (
    <>
      <aside className="hidden lg:block w-60 xl:w-64 fixed left-0 top-0 h-dvh z-40">
        <SidebarContent {...content} />
      </aside>

      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-slate-900/50" onClick={closeDrawer} />
          <div className="relative w-72 max-w-[85vw] h-full shadow-xl">
            <SidebarContent {...content} onClose={closeDrawer} />
          </div>
        </div>
      )}
    </>
  );
}
