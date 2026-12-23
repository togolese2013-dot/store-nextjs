"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreVertical } from "lucide-react";

export const ICON_BUTTON = "w-9 h-9 inline-flex items-center justify-center rounded-[10px] text-slate-600 hover:bg-slate-200/70 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 aria-expanded:bg-emerald-800 aria-expanded:text-white";
const MENU_WIDTH = 264;

export interface RowAction {
  label:   string;
  icon:    React.ElementType;
  run:     () => void;
  danger?: boolean;
}

interface Props {
  /** Row the menu belongs to, read by screen readers */
  name:     string;
  /** Reminder of the row at the top of the menu */
  overline: string;
  title:    string;
  amount:   string;
  actions:  RowAction[];
}

/** "More actions" button of a table row, with its menu. */
export default function RowMenu({ name, overline, title, amount, actions }: Props) {
  // Fixed position: the table scrolls sideways and would cut a menu placed inside it.
  // On phones ("sheet") it slides over the bottom of the screen instead.
  const [menu, setMenu] = useState<{ left: number; top?: number; bottom?: number; sheet: boolean } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const opener  = useRef<HTMLButtonElement>(null);

  function open() {
    if (!opener.current) return;
    const box    = opener.current.getBoundingClientRect();
    const height = actions.length * 42 + 90; // rows, reminder, separators and padding
    setMenu({
      sheet: window.innerWidth < 768,
      left: Math.max(8, Math.min(box.right, window.innerWidth - 8) - MENU_WIDTH),
      ...(box.bottom + height + 8 > window.innerHeight && box.top > height
        ? { bottom: window.innerHeight - box.top + 4 }
        : { top: box.bottom + 4 }),
    });
  }

  useEffect(() => {
    if (!menu) return;
    // The sheet takes the focus itself, so that no action looks already chosen
    if (menu.sheet) menuRef.current?.focus({ preventScroll: true });
    else menuRef.current?.querySelector("button")?.focus({ preventScroll: true });
    const close     = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { close(); opener.current?.focus(); }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const buttons = [...(menuRef.current?.querySelectorAll("button") ?? [])];
      const next    = buttons.indexOf(document.activeElement as HTMLButtonElement) + (e.key === "ArrowDown" ? 1 : -1);
      buttons[(next + buttons.length) % buttons.length]?.focus();
    };
    document.addEventListener("keydown", onKey);
    if (!menu.sheet) {
      window.addEventListener("scroll", close, true);
      window.addEventListener("resize", close);
    }
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [menu]);

  return (
    <>
      <button ref={opener} type="button" onClick={() => (menu ? setMenu(null) : open())} aria-label={`Actions pour ${name}`} title="Plus d'actions"
        aria-haspopup="menu" aria-expanded={menu !== null} className={ICON_BUTTON}>
        <MoreVertical className="w-4 h-4" />
      </button>

      {/* Out of the row: a faded row would fade its menu too */}
      {menu && createPortal(
        <>
          {/* Catches the closing click, which would otherwise open the row underneath */}
          <div className={`fixed inset-0 z-50 ${menu.sheet ? "bg-slate-900/50" : ""}`} onClick={() => setMenu(null)} />
          <div ref={menuRef} role="menu" tabIndex={-1} aria-label={`Actions pour ${name}`}
            style={menu.sheet ? undefined : { left: menu.left, top: menu.top, bottom: menu.bottom, width: MENU_WIDTH }}
            className={`fixed z-50 bg-white shadow-xl focus:outline-none ${menu.sheet
              ? "inset-x-0 bottom-0 rounded-t-[18px] px-3 pt-2.5 pb-[max(1rem,env(safe-area-inset-bottom))]"
              : "rounded-[12px] p-1.5"}`}>
            {menu.sheet && <div aria-hidden="true" className="w-10 h-1 mx-auto mb-2 rounded-full bg-slate-300" />}
            <div className="px-2.5 pt-1.5 pb-2">
              <p className="text-xs text-slate-600">{overline}</p>
              <p className={`flex gap-1 font-semibold text-slate-900 ${menu.sheet ? "text-base" : "text-sm"}`}>
                <span className="truncate">{title}</span>
                <span className="shrink-0">· {amount}</span>
              </p>
            </div>
            {actions.map((a, i) => (
              <div key={a.label} role="none">
                {(i === 0 || a.danger) && <div aria-hidden="true" className="h-px mx-1 my-1 bg-slate-200" />}
                <button type="button" role="menuitem" onClick={() => { setMenu(null); a.run(); }}
                  className={`w-full flex items-center gap-2.5 px-2.5 rounded-[9px] font-medium text-left transition-colors focus:outline-none ${menu.sheet ? "h-[52px] text-[15px]" : "h-[42px] text-sm"} ${a.danger
                    ? "text-red-700 hover:bg-red-50 focus:bg-red-50"
                    : "text-slate-700 hover:bg-emerald-100 hover:text-emerald-800 focus:bg-emerald-100 focus:text-emerald-800"}`}>
                  {menu.sheet ? (
                    <span className={`w-8 h-8 shrink-0 inline-flex items-center justify-center rounded-[9px] ${a.danger ? "bg-red-100 text-red-700" : "bg-emerald-100 text-emerald-800"}`}>
                      <a.icon className="w-[18px] h-[18px]" />
                    </span>
                  ) : <a.icon className="w-[18px] h-[18px] shrink-0" />}
                  {a.label}
                </button>
              </div>
            ))}
          </div>
        </>,
        document.body
      )}
    </>
  );
}
