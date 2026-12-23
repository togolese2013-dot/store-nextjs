import AssistantManager from "@/components/admin/AssistantManager";
import PageHeader from "@/components/admin/PageHeader";
import { getAssistantData, getResumeIA } from "@/lib/assistant";

export const metadata = { title: "Assistant IA" };

export const dynamic = "force-dynamic";

export default async function AssistantPage() {
  const result = await Promise.all([getAssistantData(), getResumeIA()]).catch(err => {
    console.error("[assistant]", err);
    return null;
  });

  return (
    <div className="space-y-4">
      <PageHeader title="Assistant IA" />
      {result
        ? <AssistantManager data={result[0]} resume={result[1]} />
        : <p role="alert" className="bg-white rounded-[12px] shadow-sm p-4 text-sm text-red-700">Les chiffres n&apos;ont pas pu être chargés. Rechargez la page.</p>}
    </div>
  );
}
