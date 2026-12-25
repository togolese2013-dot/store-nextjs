import PacksManager from "@/components/admin/PacksManager";

export const metadata = { title: "Packs" };

// Who may open it: admin-access.ts
export default function PacksPage() {
  return <PacksManager />;
}
