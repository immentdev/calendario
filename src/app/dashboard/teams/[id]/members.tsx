"use client";

import { useState, useTransition } from "react";
import { addMemberAction, removeMemberAction, setPriorityAction } from "../../team-actions";

type Member = { userId: string; name: string; email: string; priority: number; connected: boolean };

export function Members({ teamId, members, me }: { teamId: string; members: Member[]; me: string }) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) =>
    start(async () => {
      setError(null);
      const r = await fn();
      if (r.ok) after?.();
      else setError(r.error ?? "Errore, riprova.");
    });

  return (
    <div>
      <ul className="card divide-y divide-imm-neutral-mid">
        {members.map((m) => (
          <li key={m.userId} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
            <div>
              <div className="font-semibold">{m.name}{m.userId === me && <span className="font-normal text-imm-blue-mid"> (tu)</span>}</div>
              <div className="text-imm-blue-mid">{m.email}</div>
              {!m.connected && <div className="text-imm-magenta-dark">Calendario Google non collegato: non riceve prenotazioni finché non lo collega.</div>}
            </div>
            <div className="flex items-center gap-3">
              <label className="text-xs text-imm-blue-mid">Priorità
                <input
                  key={`${m.userId}-${m.priority}`} className="field !mt-1 !w-20" type="number" min={0} max={999} defaultValue={m.priority}
                  onBlur={(e) => { const n = Number(e.target.value); if (n !== m.priority) run(() => setPriorityAction(teamId, m.userId, n)); }}
                />
              </label>
              <button type="button" className="link" disabled={pending} onClick={() => { if (confirm(`Togliere ${m.name} dal team?`)) run(() => removeMemberAction(teamId, m.userId)); }}>Rimuovi</button>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-imm-blue-mid">La priorità più bassa viene prima: nel round robin per priorità e come host principale degli eventi collettivi.</p>

      <form className="mt-5 flex flex-wrap items-start gap-2" onSubmit={(e) => { e.preventDefault(); run(() => addMemberAction(teamId, email), () => setEmail("")); }}>
        <label className="min-w-64 flex-1 text-sm">
          <span className="sr-only">Email della persona</span>
          <input className="field !mt-0" type="email" placeholder="nome@imment.it" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <button disabled={pending || !email} className="btn-secondary">Aggiungi al team</button>
      </form>
      {error && <p role="alert" className="mt-2 text-sm text-imm-magenta-dark">{error}</p>}
    </div>
  );
}
