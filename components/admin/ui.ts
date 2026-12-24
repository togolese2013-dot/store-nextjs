/** Classes shared by the pages of the "Boutique" space, so that they all look like the sales page. */
const FOCUS  = "focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-emerald-600";
const BUTTON = `h-11 px-4 inline-flex items-center justify-center gap-2 rounded-[10px] text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${FOCUS}`;

export const PRIMARY   = `${BUTTON} bg-emerald-800 text-white hover:bg-emerald-900`;
export const SECONDARY = `${BUTTON} bg-slate-200/70 text-slate-700 hover:bg-slate-200`;
export const DANGER    = `${BUTTON} bg-red-700 text-white hover:bg-red-800`;

export const LABEL = "block mb-1.5 text-sm font-semibold text-slate-700";
/** 16px on phones: below that, iOS zooms on the page when the field takes the focus */
export const INPUT = "h-11 w-full px-3.5 rounded-[10px] bg-slate-200/70 text-base sm:text-sm text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-600 disabled:opacity-50";
export const AREA  = INPUT.replace("h-11", "py-2.5 resize-none");

/** Choice button: green once chosen */
export const choice = (on: boolean) =>
  `${BUTTON} ${on ? "bg-emerald-100 text-emerald-800" : "bg-slate-200/70 text-slate-700 hover:bg-slate-200"}`;

export const CARD    = "bg-white rounded-[12px] shadow-sm";
export const EMPTY   = `${CARD} py-20 px-6 flex flex-col items-center gap-3 text-center text-slate-500`;
export const THEAD   = "bg-slate-200/70 text-slate-700";
export const TH      = "px-4 py-3 text-left text-[13px] font-semibold whitespace-nowrap";
export const TH_END  = TH.replace("text-left", "text-right");
export const TD      = "px-4 py-3";
/** Block of rows: one white card per row on phones (with MOBILE_CARDS), a single table on desktop */
export const TABLE_BOX = "lg:bg-white lg:rounded-[12px] lg:shadow-sm lg:overflow-x-auto";
export const ROW_CARDS = "max-lg:[&_tbody]:space-y-2 max-lg:[&_tr]:bg-white max-lg:[&_tr]:rounded-[12px] max-lg:[&_tr]:shadow-sm";

/** Text sizes of the sales page (13px, 12px for details) for a whole block, shared components included. Fields keep 16px on phones. */
export const COMPACT = "[--text-sm:13px] [&_[class*='text-[13px]']]:text-xs";
