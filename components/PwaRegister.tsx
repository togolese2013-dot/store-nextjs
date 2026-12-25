"use client";

import { useEffect } from "react";

export default function PwaRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    // Removes the former worker of the whole site. The one of the sale page (scope /admin) stays.
    navigator.serviceWorker.getRegistrations()
      .then(registrations => Promise.all(registrations.filter(r => new URL(r.scope).pathname === "/").map(r => r.unregister())))
      .catch(() => {});

    const { controller } = navigator.serviceWorker;
    if (controller && new URL(controller.scriptURL).pathname === "/sw.js" && !sessionStorage.getItem("pwa-v3-reload")) {
      sessionStorage.setItem("pwa-v3-reload", "1");
      window.location.reload();
    }
  }, []);
  return null;
}
