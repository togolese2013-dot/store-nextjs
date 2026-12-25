"use client";

import { createContext, useContext } from "react";

const Context = createContext(false);

/** Tells the conversations whether this account may create orders. */
export default function CommandesWhatsapp({ value, children }: { value: boolean; children: React.ReactNode }) {
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const usePeutCommander = () => useContext(Context);
