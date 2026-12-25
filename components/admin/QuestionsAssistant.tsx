"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Send } from "lucide-react";
import { QUESTION_MAX, type QuestionPosee } from "@/lib/questions-regles";
import { sendJson } from "@/lib/send-json";
import { Erreur } from "@/components/admin/Fenetre";
import { CARD, INPUT, PRIMARY, SECONDARY } from "@/components/admin/ui";

const POLL_MS = 1500;
const EXEMPLES = ["Combien ai-je vendu cette semaine ?", "Quels sont mes 5 produits les plus vendus ce mois-ci ?", "Est-ce mieux que le mois dernier ?"];

interface Data { items: QuestionPosee[]; restantes: number; active: boolean }

/** Question in plain words, answered from the figures of the shop. */
export default function QuestionsAssistant() {
  const [data,     setData]     = useState<Data | null>(null);
  const [question, setQuestion] = useState("");
  const [sending,  setSending]  = useState(false);
  const [error,    setError]    = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/assistant/questions", { cache: "no-store" }).catch(() => null);
    if (res?.ok) setData(await res.json());
  }, []);
  useEffect(() => { load(); }, [load]);

  const attente = data?.items.some(q => q.statut === "en_cours") ?? false;
  useEffect(() => {
    if (!attente) return;
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [attente, load]);

  async function ask(text: string) {
    if (sending || attente || !text.trim()) return;
    setSending(true); setError("");
    const { error: refus } = await sendJson("/api/admin/assistant/questions", "POST", { question: text.trim() });
    if (refus) setError(refus); else { setQuestion(""); await load(); }
    setSending(false);
  }

  if (!data?.active) return null;
  const [derniere, ...avant] = data.items;
  const busy = sending || attente;

  return (
    <section aria-labelledby="questions-titre" className={`${CARD} p-4 sm:p-5 space-y-3`}>
      <h2 id="questions-titre" className="text-sm font-semibold text-slate-900">Poser une question</h2>
      <form onSubmit={e => { e.preventDefault(); ask(question); }} className="flex gap-2">
        <input type="text" aria-label="Votre question" value={question} maxLength={QUESTION_MAX} placeholder={EXEMPLES[0]} onChange={e => setQuestion(e.target.value)} className={INPUT} />
        <button type="submit" disabled={busy || !question.trim()} className={`${PRIMARY} shrink-0 max-sm:w-11 max-sm:!px-0`}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} <span className="max-sm:sr-only">Demander</span>
        </button>
      </form>
      {error && <Erreur message={error} />}
      {data.items.length === 0 && (
        <div className="flex flex-wrap gap-2">
          {EXEMPLES.map(e => <button key={e} type="button" disabled={busy} onClick={() => ask(e)} className={`${SECONDARY} !h-auto min-h-10 py-2 text-left`}>{e}</button>)}
        </div>
      )}
      {derniere && <div aria-live="polite"><Reponse q={derniere} /></div>}
      {avant.length > 0 && (
        <details>
          <summary className="py-1 cursor-pointer text-sm text-slate-600 rounded-[4px] focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">Questions précédentes</summary>
          <div className="mt-2 space-y-4">{avant.map(q => <Reponse key={q.id} q={q} />)}</div>
        </details>
      )}
      <p className="text-xs text-slate-500">
        L&apos;IA reçoit votre question, les totaux, et les noms des produits et des vendeurs. Jamais ceux des clients : n&apos;en écrivez pas ici.
        {data.restantes <= 10 && ` Encore ${data.restantes} question${data.restantes > 1 ? "s" : ""} aujourd'hui.`}
      </p>
    </section>
  );
}

function Reponse({ q }: { q: QuestionPosee }) {
  return (
    <div className="text-sm">
      <p className="font-semibold text-slate-900 break-words">{q.question}</p>
      {q.statut === "en_cours" ? <p className="mt-1 text-slate-600">Calcul en cours…</p>
        : q.statut === "echec" ? <p className="mt-1 text-red-700">Pas de réponse cette fois. Reposez la question.</p>
        : <>
            <p className="mt-1 text-slate-700 whitespace-pre-line break-words leading-relaxed">{q.reponse}</p>
            {!q.sur && <p className="mt-1 text-amber-800">Un nombre de cette réponse ne vient pas directement de vos chiffres : vérifiez-le.</p>}
            {q.calculs.length > 0 && <p className="mt-1 text-xs text-slate-500">D&apos;après : {q.calculs.join(", ")}</p>}
          </>}
    </div>
  );
}
