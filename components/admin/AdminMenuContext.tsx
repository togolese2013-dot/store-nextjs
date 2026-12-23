"use client";

import { createContext, useContext } from "react";
import { Menu } from "lucide-react";

/** Opens the mobile sidebar. Null on full-screen pages, which have no sidebar. */
export const AdminMenuContext = createContext<(() => void) | null>(null);

export function AdminMenuButton() {
  const openMenu = useContext(AdminMenuContext);
  if (!openMenu) return null;
  return (
    <button type="button" onClick={openMenu}
      className="lg:hidden shrink-0 h-10 px-3.5 inline-flex items-center gap-2 rounded-[10px] bg-slate-200/70 text-slate-700 text-sm font-semibold hover:bg-slate-200 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
      <Menu className="w-4 h-4" /> Menu
    </button>
  );
}
