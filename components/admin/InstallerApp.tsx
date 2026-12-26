"use client";

import { useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Download, Share, SquarePlus } from "lucide-react";
import { installer, lireInstallation, suivreInstallation } from "@/lib/installation";
import Fenetre from "@/components/admin/Fenetre";
import { CARD, PRIMARY } from "@/components/admin/ui";

/** Null while the page is not in the browser yet */
const useInstallation = () => useSyncExternalStore(suivreInstallation, lireInstallation, () => null);

const ETAPES = [
  { icon: Share,      titre: "Touchez le bouton Partager",           detail: "Le carré avec une flèche vers le haut, dans la barre du navigateur." },
  { icon: SquarePlus, titre: "Choisissez « Sur l'écran d'accueil »", detail: "Faites défiler la liste si vous ne le voyez pas." },
  { icon: Download,   titre: "Touchez « Ajouter »",                  detail: "Ouvrez ensuite l'application depuis sa nouvelle icône." },
];

function EtapesIphone({ onClose }: { onClose: () => void }) {
  // Out of the menu, which would cut the window
  return createPortal(
    <Fenetre title="Installer l'application" subtitle="Sur iPhone et iPad, en trois étapes" onClose={onClose}>
      <ol className="space-y-4">
        {ETAPES.map(({ icon: Icon, titre, detail }, i) => (
          <li key={titre} className="flex items-start gap-3">
            <span className="w-12 h-12 shrink-0 inline-flex items-center justify-center rounded-[10px] bg-emerald-100 text-emerald-800"><Icon className="w-6 h-6" aria-hidden="true" /></span>
            <span className="min-w-0">
              <span className="block font-semibold text-slate-900">{i + 1}. {titre}</span>
              <span className="block text-sm text-slate-600">{detail}</span>
            </span>
          </li>
        ))}
      </ol>
      <button type="button" onClick={onClose} className={`${PRIMARY} mt-5 w-full`}>J&apos;ai compris</button>
    </Fenetre>, document.body);
}

/** Row of the side menu, only where the application can be installed from here. */
export function InstallerMenu({ className }: { className: string }) {
  const etat = useInstallation();
  const [aide, setAide] = useState(false);
  if (etat !== "directe" && etat !== "iphone") return null;
  return (
    <>
      <button type="button" onClick={() => (etat === "directe" ? installer() : setAide(true))} className={className}>
        <Download className="w-[18px] h-[18px] shrink-0" /> <span className="flex-1 text-left">Installer l&apos;application</span>
      </button>
      {aide && <EtapesIphone onClose={() => setAide(false)} />}
    </>
  );
}

/** Block of the account page. Nothing once the application is installed. */
export default function InstallerApp() {
  const etat = useInstallation();
  const [aide, setAide] = useState(false);
  if (etat === null || etat === "installee") return null;
  return (
    <div className={`${CARD} p-5 space-y-3`}>
      <div>
        <h2 className="font-bold text-slate-900">Installer l&apos;application</h2>
        <p className="text-sm text-slate-600">Une icône sur votre appareil, pour ouvrir l&apos;admin directement et recevoir les notifications.</p>
      </div>
      {etat === "manuelle"
        ? <p className="text-sm text-slate-600">Ouvrez le menu de votre navigateur, puis « Installer l&apos;application » ou « Ajouter à l&apos;écran d&apos;accueil ». Si vous ne le trouvez pas, utilisez Chrome ou Edge.</p>
        : <button type="button" onClick={() => (etat === "directe" ? installer() : setAide(true))} className={PRIMARY}>
            <Download className="w-4 h-4" /> {etat === "directe" ? "Installer" : "Voir les étapes"}
          </button>}
      {aide && <EtapesIphone onClose={() => setAide(false)} />}
    </div>
  );
}
