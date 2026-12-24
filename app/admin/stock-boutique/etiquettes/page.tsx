import EtiquettesManager from "@/components/admin/EtiquettesManager";

export const metadata = { title: "Étiquettes" };

// Same right as the shop stock (see admin-access.ts)
export default function EtiquettesPage() {
  return <EtiquettesManager />;
}
