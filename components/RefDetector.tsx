"use client";

import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { isReseau, ORIGINE_COOKIE } from "@/lib/origines";

export default function RefDetector() {
  const params = useSearchParams();

  useEffect(() => {
    const garder = (name: string, value: string, days: number) => {
      const expires = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toUTCString();
      document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
    };
    const ref = params.get("ref");
    if (ref) garder("ts_ref", ref.toUpperCase(), 30);
    // Network that brought the customer, noted on the order
    const src = params.get("src")?.toLowerCase();
    if (isReseau(src)) garder(ORIGINE_COOKIE, src, 7);
  }, [params]);

  return null;
}
