import JournalManager from "@/components/admin/JournalManager";

export const metadata = { title: "Historique" };

// Who may open it: admin-access.ts
export default function JournalPage() {
  return <JournalManager />;
}
