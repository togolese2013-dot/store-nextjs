"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { Trophy, Trash2, Users, RotateCcw, Send, Check, Loader2 } from "lucide-react";
import PageHeader from "@/components/admin/PageHeader";
import TabBar from "@/components/admin/TabBar";
import Fenetre, { Boutons, Chargement, Confirmation, Erreur } from "@/components/admin/Fenetre";
import { ICON_BUTTON } from "@/components/admin/RowMenu";
import { AMBER, GREEN, GREY, Tag } from "@/components/admin/VentesTable";
import { CARD, EMPTY, INPUT, LABEL, PRIMARY, ROW_CARDS, SECONDARY, TABLE_BOX, TD, TH, TH_END, THEAD } from "@/components/admin/ui";
import { MOBILE_CARDS } from "./mobileCards";

interface TombolaSession {
  id: number;
  nom: string;
  statut: "draft" | "active" | "termine";
  min_montant: number;
  min_participants: number;
  prize_description: string | null;
  winner_facture_id: number | null;
  winner_nom: string | null;
  winner_tel: string | null;
  winner_montant: number | null;
  winner_reference: string | null;
  notifie: boolean;
  created_at: string;
  completed_at: string | null;
}

interface TombolaParticipant {
  facture_id: number;
  reference: string;
  client_nom: string;
  client_tel: string | null;
  total: number;
  created_at: string;
}

const SEGMENT_COLORS = [
  "#4f46e5", "#7c3aed", "#db2777", "#ea580c",
  "#ca8a04", "#16a34a", "#0891b2", "#dc2626",
  "#9333ea", "#0284c7", "#15803d", "#b45309",
];

function formatPrice(n: number) {
  return new Intl.NumberFormat("fr-FR").format(n) + " FCFA";
}

const STATUTS = {
  termine: { label: "Terminé",   color: GREEN },
  active:  { label: "Actif",     color: AMBER },
  draft:   { label: "Brouillon", color: GREY },
};

type TombolaForm = { nom: string; min_montant: string; min_participants: string; prize_description: string };

const EMPTY_FORM: TombolaForm = { nom: "", min_montant: "50000", min_participants: "10", prize_description: "" };

function Champs({ form, disabled, onChange }: { form: TombolaForm; disabled?: boolean; onChange: (patch: Partial<TombolaForm>) => void }) {
  const field = `${INPUT} mt-1.5 font-normal`;
  return (
    <>
      <label className={LABEL}>
        Nom de la tombola
        <input value={form.nom} disabled={disabled} onChange={e => onChange({ nom: e.target.value })} className={field} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={`${LABEL} min-w-0`}>
          Montant min. (FCFA)
          <input type="number" inputMode="numeric" value={form.min_montant} disabled={disabled} onChange={e => onChange({ min_montant: e.target.value })} className={field} />
          <span className="block mt-1 text-xs font-normal text-slate-600">Par facture payée</span>
        </label>
        <label className={`${LABEL} min-w-0`}>
          Participants min.
          <input type="number" inputMode="numeric" value={form.min_participants} disabled={disabled} onChange={e => onChange({ min_participants: e.target.value })} className={field} />
          <span className="block mt-1 text-xs font-normal text-slate-600">Pour activer la roue</span>
        </label>
      </div>
      <label className={LABEL}>
        Lot à gagner
        <input placeholder="Ex : Smartphone" value={form.prize_description} disabled={disabled} onChange={e => onChange({ prize_description: e.target.value })} className={field} />
      </label>
    </>
  );
}

// ─── Spinning Wheel ────────────────────────────────────────────────────────────

function SpinWheel({
  participants,
  spinning,
  winnerIndex,
  onSpinEnd,
}: {
  participants: TombolaParticipant[];
  spinning: boolean;
  winnerIndex: number | null;
  onSpinEnd: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rotation, setRotation] = useState(0);
  const rotationRef = useRef(0);
  const animRef = useRef<number | null>(null);

  const n = participants.length;

  const drawWheel = useCallback((rot: number) => {
    const canvas = canvasRef.current;
    if (!canvas || n === 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const radius = cx - 4;
    const segDeg = (2 * Math.PI) / n;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    for (let i = 0; i < n; i++) {
      const start = rot + i * segDeg - Math.PI / 2;
      const end   = start + segDeg;

      // Segment
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, radius, start, end);
      ctx.closePath();
      ctx.fillStyle = SEGMENT_COLORS[i % SEGMENT_COLORS.length];
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.stroke();

      // Label
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(start + segDeg / 2);
      ctx.textAlign = "right";
      ctx.fillStyle = "#fff";
      const fontSize = Math.max(9, Math.min(13, 200 / n));
      ctx.font = `bold ${fontSize}px sans-serif`;
      const label = participants[i].client_nom.length > 14
        ? participants[i].client_nom.slice(0, 13) + "…"
        : participants[i].client_nom;
      ctx.fillText(label, radius - 8, 4);
      ctx.restore();
    }

    // Center circle
    ctx.beginPath();
    ctx.arc(cx, cy, 18, 0, 2 * Math.PI);
    ctx.fillStyle = "#fff";
    ctx.fill();
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Pointer (triangle at top)
    const px = cx;
    const py = 2;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px - 10, py + 22);
    ctx.lineTo(px + 10, py + 22);
    ctx.closePath();
    ctx.fillStyle = "#1e293b";
    ctx.fill();
  }, [n, participants]);

  useEffect(() => {
    drawWheel(rotationRef.current);
  }, [drawWheel]);

  useEffect(() => {
    if (!spinning || winnerIndex === null || n === 0) return;

    const segRad = (2 * Math.PI) / n;
    const winnerCenter = (winnerIndex + 0.5) * segRad;
    // Pointer at top (π/2 offset already handled by -π/2 in draw)
    // Need winner center at top: rotation such that winnerCenter + finalRot = 0 (mod 2π)
    const targetFinal = (2 * Math.PI - winnerCenter) + 8 * 2 * Math.PI;
    const startRot = rotationRef.current;
    const totalDelta = targetFinal - (startRot % (2 * Math.PI));

    const duration = 7000;
    const startTime = performance.now();

    function easeOut(t: number) {
      return 1 - Math.pow(1 - t, 4);
    }

    function frame(now: number) {
      const elapsed = now - startTime;
      const t = Math.min(elapsed / duration, 1);
      const eased = easeOut(t);
      const currentRot = startRot + totalDelta * eased;
      rotationRef.current = currentRot;
      setRotation(currentRot);
      drawWheel(currentRot);

      if (t < 1) {
        animRef.current = requestAnimationFrame(frame);
      } else {
        onSpinEnd();
      }
    }

    animRef.current = requestAnimationFrame(frame);
    return () => { if (animRef.current) cancelAnimationFrame(animRef.current); };
  }, [spinning, winnerIndex, n, drawWheel, onSpinEnd]);

  // Keep rotation ref in sync
  useEffect(() => { rotationRef.current = rotation; }, [rotation]);

  if (n === 0) return null;

  return (
    <div className="flex flex-col items-center gap-4">
      <canvas
        ref={canvasRef}
        width={300}
        height={300}
        className="max-w-full rounded-full shadow-xl"
      />
    </div>
  );
}

// ─── Confetti ─────────────────────────────────────────────────────────────────

function Confetti() {
  const colors = ["#4f46e5", "#f59e0b", "#10b981", "#ec4899", "#3b82f6", "#f97316"];
  return (
    <div className="pointer-events-none fixed inset-0 z-50 overflow-hidden">
      {Array.from({ length: 60 }).map((_, i) => (
        <div
          key={i}
          className="absolute w-2 h-3 opacity-90 animate-confetti"
          style={{
            left:             `${Math.random() * 100}%`,
            top:              `-${Math.random() * 20 + 5}%`,
            backgroundColor:  colors[i % colors.length],
            transform:        `rotate(${Math.random() * 360}deg)`,
            animationDuration:`${Math.random() * 2 + 2}s`,
            animationDelay:   `${Math.random() * 0.5}s`,
          }}
        />
      ))}
    </div>
  );
}

// ─── Main Component ────────────────────────────────────────────────────────────

export default function TombolaManager() {
  const [sessions, setSessions] = useState<TombolaSession[]>([]);
  const [selected, setSelected] = useState<TombolaSession | null>(null);
  const [participants, setParticipants] = useState<TombolaParticipant[]>([]);
  const [participantsReady, setParticipantsReady] = useState(false);
  const [tab, setTab] = useState<"config" | "participants" | "roue">("config");
  const [loading, setLoading] = useState(true);
  const [loadingPart, setLoadingPart] = useState(false);
  const [saving, setSaving] = useState(false);
  const [spinning, setSpinning] = useState(false);
  const [winnerIndex, setWinnerIndex] = useState<number | null>(null);
  const [currentWinner, setCurrentWinner] = useState<TombolaParticipant | null>(null);
  const [showConfetti, setShowConfetti] = useState(false);
  const [notifying, setNotifying] = useState(false);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);

  const [toDelete, setToDelete] = useState<TombolaSession | null>(null);
  const [form,    setForm]    = useState<TombolaForm>(EMPTY_FORM); // tombola on screen
  const [newForm, setNewForm] = useState<TombolaForm>(EMPTY_FORM); // creation window

  const fetchSessions = useCallback(async () => {
    setLoading(true);
    const res = await fetch("/api/admin/tombola");
    const json = await res.json();
    const list: TombolaSession[] = json.data ?? [];
    setSessions(list);
    // The tombola on screen follows: a winner already told must not be told twice
    setSelected(current => current && (list.find(s => s.id === current.id) ?? current));
    setLoading(false);
  }, []);

  useEffect(() => { fetchSessions(); }, [fetchSessions]);

  const fetchParticipants = useCallback(async (sessionId: number) => {
    setLoadingPart(true);
    const res = await fetch(`/api/admin/tombola/${sessionId}/participants`);
    const json = await res.json();
    setParticipants(json.data ?? []);
    setParticipantsReady(json.ready ?? false);
    setLoadingPart(false);
  }, []);

  function selectSession(s: TombolaSession) {
    setSelected(s);
    setTab("config");
    setForm({
      nom:               s.nom,
      min_montant:       String(s.min_montant),
      min_participants:  String(s.min_participants),
      prize_description: s.prize_description ?? "",
    });
    setCurrentWinner(null);
    setWinnerIndex(null);
    setSpinning(false);
    setShowConfetti(false);
    setError("");
    fetchParticipants(s.id);
  }

  async function handleSave() {
    if (!selected) return;
    setSaving(true);
    setError("");
    const res = await fetch("/api/admin/tombola", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id:                selected.id,
        nom:               form.nom,
        min_montant:       Number(form.min_montant),
        min_participants:  Number(form.min_participants),
        prize_description: form.prize_description || null,
      }),
    });
    const json = await res.json();
    if (json.ok) {
      await fetchSessions();
      await fetchParticipants(selected.id);
    } else {
      setError(json.error ?? "Erreur sauvegarde");
    }
    setSaving(false);
  }

  async function handleCreate() {
    setSaving(true);
    setError("");
    const res = await fetch("/api/admin/tombola", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nom:               newForm.nom || "Tombola",
        min_montant:       Number(newForm.min_montant) || 50000,
        min_participants:  Number(newForm.min_participants) || 10,
        prize_description: newForm.prize_description || null,
      }),
    });
    const json = await res.json();
    if (json.ok) {
      setShowCreate(false);
      await fetchSessions();
    } else {
      setError(json.error ?? "Erreur création");
    }
    setSaving(false);
  }

  async function handleDelete(id: number): Promise<string | null> {
    const res = await fetch(`/api/admin/tombola/${id}`, { method: "DELETE" });
    if (!res.ok) return "La tombola n'a pas été supprimée.";
    if (selected?.id === id) setSelected(null);
    setToDelete(null);
    fetchSessions();
    return null;
  }

  function handleSpin() {
    if (!participantsReady || participants.length === 0 || spinning) return;
    const idx = Math.floor(Math.random() * participants.length);
    setWinnerIndex(idx);
    setCurrentWinner(participants[idx]);
    setSpinning(true);
    setShowConfetti(false);
  }

  async function handleSpinEnd() {
    setSpinning(false);
    setShowConfetti(true);
    if (!selected || !currentWinner) return;
    // Lock winner in DB
    await fetch(`/api/admin/tombola/${selected.id}/spin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ winner_facture_id: currentWinner.facture_id }),
    });
    await fetchSessions();
    setTimeout(() => setShowConfetti(false), 5000);
  }

  async function handleNotify() {
    if (!selected) return;
    setNotifying(true);
    const res = await fetch(`/api/admin/tombola/${selected.id}/notify`, {
      method: "POST",
    });
    const json = await res.json();
    if (json.ok) {
      await fetchSessions();
    } else {
      setError(json.error ?? "Erreur WhatsApp");
    }
    setNotifying(false);
  }

  const isTermine = selected?.statut === "termine";
  const canSpin   = participantsReady && !spinning && !isTermine;

  const progress  = selected ? Math.min(100, Math.round((participants.length / selected.min_participants) * 100)) : 0;
  const missing   = selected ? selected.min_participants - participants.length : 0;

  return (
    <div className="space-y-5">
      {showConfetti && <Confetti />}

      <PageHeader title="Tombola" ctaLabel="Nouvelle tombola" ctaShortLabel="Tombola"
        onCtaClick={() => { setNewForm(EMPTY_FORM); setError(""); setShowCreate(true); }} />

      {loading && sessions.length === 0 ? <Chargement /> : sessions.length === 0 ? (
        <div className={EMPTY}><Trophy className="w-10 h-10 opacity-30" /><p className="font-semibold">Aucune tombola</p></div>
      ) : (
        <div className="grid md:grid-cols-[260px_minmax(0,1fr)] lg:grid-cols-[300px_minmax(0,1fr)] gap-3 items-start">

          {/* ── Tombolas ── */}
          <ul className="space-y-2">
            {sessions.map(s => {
              const on = selected?.id === s.id;
              return (
                <li key={s.id} className={`flex items-start rounded-[12px] shadow-sm transition-colors ${on ? "bg-emerald-100" : "bg-white hover:bg-slate-50"}`}>
                  <button type="button" aria-pressed={on} onClick={() => selectSession(s)} className="flex-1 min-w-0 p-3.5 text-left rounded-[12px] focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0 font-semibold text-slate-900 leading-snug break-words">{s.nom}</span>
                      <Tag {...(STATUTS[s.statut] ?? STATUTS.draft)} />
                    </span>
                    <span className="block mt-0.5 text-[13px] text-slate-600">Dès {formatPrice(s.min_montant)} · {s.min_participants} participants</span>
                    {s.statut === "termine" && s.winner_nom && (
                      <span className="mt-1 flex items-center gap-1.5 text-[13px] font-semibold text-emerald-800"><Trophy className="w-3.5 h-3.5 shrink-0" /> {s.winner_nom}</span>
                    )}
                  </button>
                  {s.statut === "draft" && (
                    <button type="button" aria-label={`Supprimer ${s.nom}`} title="Supprimer" onClick={() => setToDelete(s)} className={`${ICON_BUTTON} shrink-0 mt-2 mr-2`}><Trash2 className="w-4 h-4" /></button>
                  )}
                </li>
              );
            })}
          </ul>

          {/* ── Selected tombola ── */}
          {!selected ? (
            <p className={`${EMPTY} max-md:hidden`}>Choisissez une tombola</p>
          ) : (
            <div className="min-w-0 space-y-4">
              <section className="p-4 sm:p-5 rounded-[12px] bg-emerald-800 text-white">
                <h2 className="text-lg font-bold break-words">{selected.nom}</h2>
                <p className="mt-2 flex justify-between gap-3 text-sm text-emerald-100"><span>{participants.length} participants sur {selected.min_participants}</span><span className="tabular-nums">{progress} %</span></p>
                <div className="mt-1.5 h-2 rounded-[4px] bg-emerald-900 overflow-hidden"><div className="h-full bg-emerald-200 transition-all duration-500" style={{ width: `${progress}%` }} /></div>
                {participantsReady && !isTermine && <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold"><Check className="w-4 h-4" /> Prêt à lancer</p>}
              </section>

              <TabBar active={tab} onChange={k => setTab(k as typeof tab)} tabs={[
                { key: "config",       label: "Réglages" },
                { key: "participants", label: "Participants", count: participants.length },
                { key: "roue",         label: "Roue" },
              ]} />

              {error && !showCreate && <Erreur message={error} />}

              {tab === "config" && (
                <div className="space-y-3">
                  {isTermine && selected.winner_nom && (
                    <section className={`${CARD} p-4 sm:p-5`}>
                      <h3 className="flex items-center gap-2 font-bold text-slate-900"><Trophy className="w-5 h-5 text-emerald-800" /> Gagnant</h3>
                      <p className="mt-2 text-lg font-bold text-slate-900 break-words">{selected.winner_nom}</p>
                      <p className="text-sm text-slate-600">{[selected.winner_tel, selected.winner_reference, selected.winner_montant && formatPrice(selected.winner_montant)].filter(Boolean).join(" · ")}</p>
                      {selected.prize_description && <p className="mt-1 text-sm font-semibold text-slate-900">Lot : {selected.prize_description}</p>}
                      <button type="button" onClick={handleNotify} disabled={notifying || selected.notifie} className={`${selected.notifie ? SECONDARY : PRIMARY} mt-3`}>
                        {notifying ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                        {selected.notifie ? "WhatsApp envoyé ✓" : "Prévenir par WhatsApp"}
                      </button>
                    </section>
                  )}
                  <section className={`${CARD} p-4 sm:p-5 space-y-4`}>
                    <Champs form={form} disabled={isTermine} onChange={patch => setForm(f => ({ ...f, ...patch }))} />
                    {!isTermine && (
                      <button type="button" onClick={handleSave} disabled={saving} className={`${PRIMARY} max-sm:w-full`}>
                        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Enregistrer
                      </button>
                    )}
                  </section>
                </div>
              )}

              {tab === "participants" && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm text-slate-600">Factures payées dès {formatPrice(selected.min_montant)}</p>
                    <button type="button" onClick={() => fetchParticipants(selected.id)} className={`${SECONDARY} shrink-0`}><RotateCcw className="w-4 h-4" /> Actualiser</button>
                  </div>
                  {loadingPart ? <Chargement /> : participants.length === 0 ? (
                    <div className={EMPTY}><Users className="w-10 h-10 opacity-30" /><p className="font-semibold">Aucune facture éligible pour le moment</p></div>
                  ) : (
                    <div className={TABLE_BOX}>
                      <table className={`${MOBILE_CARDS} ${ROW_CARDS} w-full text-sm`}>
                        <thead className={THEAD}>
                          <tr>
                            <th scope="col" className={TH}>N°</th>
                            <th scope="col" className={TH}>Client</th>
                            <th scope="col" className={TH}>Référence</th>
                            <th scope="col" className={TH_END}>Montant</th>
                            <th scope="col" className={TH}>Date</th>
                          </tr>
                        </thead>
                        <tbody className="lg:divide-y lg:divide-slate-100">
                          {participants.map((p, i) => (
                            <tr key={p.facture_id} className="lg:hover:bg-slate-50 transition-colors">
                              <td data-label="N°" className={TD}>
                                {/* Same colour as the slice of the wheel */}
                                <span className="inline-flex min-w-6 h-6 px-1 rounded-[8px] text-white text-xs items-center justify-center font-bold" style={{ backgroundColor: SEGMENT_COLORS[i % SEGMENT_COLORS.length] }}>{i + 1}</span>
                              </td>
                              <td data-primary className={TD}><p className="font-semibold text-slate-900 break-words">{p.client_nom}</p>{p.client_tel && <p className="text-[13px] text-slate-600">{p.client_tel}</p>}</td>
                              <td data-label="Référence" className={`${TD} text-slate-600`}>{p.reference}</td>
                              <td data-label="Montant" className={`${TD} text-right font-bold text-slate-900 tabular-nums whitespace-nowrap`}>{formatPrice(p.total)}</td>
                              <td data-label="Date" className={`${TD} text-slate-600 whitespace-nowrap`}>{new Date(p.created_at).toLocaleDateString("fr-FR")}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {tab === "roue" && (
                <section className={`${CARD} p-4 sm:p-6 flex flex-col items-center gap-5`}>
                  {!participantsReady && !isTermine && (
                    <p className="w-full max-w-sm p-3 rounded-[10px] bg-amber-100 text-center text-sm text-amber-800">
                      <strong className="block font-semibold">Roue non disponible</strong>
                      Encore {missing} facture{missing > 1 ? "s" : ""} nécessaire{missing > 1 ? "s" : ""}.
                    </p>
                  )}

                  {isTermine && selected.winner_nom ? (
                    <div className="py-4 text-center">
                      <Trophy className="w-12 h-12 mx-auto text-emerald-800" />
                      <p className="mt-3 text-sm text-slate-600">Gagnant</p>
                      <p className="text-2xl font-bold text-slate-900 break-words">{selected.winner_nom}</p>
                      {selected.winner_tel && <p className="text-sm text-slate-600">{selected.winner_tel}</p>}
                      {selected.prize_description && <p className="mt-2 text-sm font-semibold text-slate-900">Lot : {selected.prize_description}</p>}
                    </div>
                  ) : (
                    <>
                      {participants.length > 0 && <SpinWheel participants={participants} spinning={spinning} winnerIndex={winnerIndex} onSpinEnd={handleSpinEnd} />}

                      {currentWinner && !spinning && (
                        <div role="status" className="w-full max-w-sm p-4 rounded-[12px] bg-emerald-100 text-center text-emerald-800">
                          <p className="text-sm font-semibold">🎉 Gagnant !</p>
                          <p className="text-xl font-bold break-words">{currentWinner.client_nom}</p>
                          <p className="text-sm">{currentWinner.reference} · {formatPrice(currentWinner.total)}</p>
                        </div>
                      )}

                      <button type="button" onClick={handleSpin} disabled={!canSpin} className={`${PRIMARY} px-8`}>
                        {spinning ? <><Loader2 className="w-4 h-4 animate-spin" /> La roue tourne…</> : "Lancer la roue"}
                      </button>
                    </>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      )}

      {showCreate && (
        <Fenetre title="Nouvelle tombola" busy={saving} onClose={() => setShowCreate(false)}>
          <form onSubmit={e => { e.preventDefault(); if (!saving) handleCreate(); }} className="space-y-4">
            <Champs form={newForm} onChange={patch => setNewForm(f => ({ ...f, ...patch }))} />
            {error && <Erreur message={error} />}
            <Boutons label="Créer" saving={saving} onClose={() => setShowCreate(false)} />
          </form>
        </Fenetre>
      )}
      {toDelete && (
        <Confirmation title="Supprimer cette tombola ?" subtitle={toDelete.nom} message="Cette action est irréversible." actionLabel="Supprimer" danger
          onConfirm={() => handleDelete(toDelete.id)} onClose={() => setToDelete(null)} />
      )}
    </div>
  );
}
