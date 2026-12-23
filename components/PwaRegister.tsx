"use client";

import { useEffect } from "react";

export default function PwaRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    navigator.serviceWorker.getRegistrations()
      .then(registrations => Promise.all(registrations.map(registration => registration.unregister())))
      .catch(() => {});

    if (navigator.serviceWorker.controller && !sessionStorage.getItem("pwa-v3-reload")) {
      sessionStorage.setItem("pwa-v3-reload", "1");
      window.location.reload();
    }
  }, []);
  return null;
}
