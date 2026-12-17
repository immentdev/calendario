"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { addOverrideAction, removeOverrideAction } from "../setup-actions";

export function Overrides({ items }: { items: { id: string; date: string; label: string }[] }) {
  const router = useRouter();
  const [date, setDate] = useState("");
  const [blocked, setBlocked] = useState(true);
  const [start, setStart] = useState("10:00");
  const [end, setEnd] = useState("12:00");
  const [error, setError] = useState<string | null>(null);
  const [pending, startT] = useTransition();

  const fmt = (d: string) => new Intl.DateTimeFormat("it-IT", { weekday: "short", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

  function add(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startT(async () => {
      const r = await addOverrideAction({ date, blocked, start, end });
      if (r.ok) { setDate(""); router.refresh(); }
      else setError(r.fields ? Object.values(r.fields)[0] : r.error ?? "Errore");
    });
  }

  return (
    <section className="mt-10">
      <h2 className="heading text-lg">Eccezioni per data</h2>
      <p className="mt-1 text-sm text-imm-blue-mid">Ferie, festivi o un giorno con orari diversi dal solito. Sostituiscono la disponibilità settimanale di quel giorno.</p>

      {items.length > 0 && (
        <ul className="card mt-4 divide-y divide-imm-neutral-mid">
          {items.map((o) => (
            <li key={o.id} className="flex items-center justify-between gap-2 p-3 text-sm">
              <span><span className="font-medium capitalize">{fmt(o.date)}</span> · {o.label}</span>
              <button type="button" className="link" disabled={pending} onClick={() => startT(async () => { await removeOverrideAction(o.id); router.refresh(); })}>Rimuovi</button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={add} className="card mt-4 space-y-3 p-4 text-sm">
        <label className="block font-medium">Data<input type="date" required className="field max-w-48" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2"><input type="radio" checked={blocked} onChange={() => setBlocked(true)} /> Giorno non disponibile</label>
          <label className="flex items-center gap-2"><input type="radio" checked={!blocked} onChange={() => setBlocked(false)} /> Orario speciale</label>
        </div>
        {!blocked && (
          <div className="flex items-center gap-2">
            <input type="time" aria-label="Inizio" className="field !mt-0 !w-auto" value={start} onChange={(e) => setStart(e.target.value)} />
            <span>–</span>
            <input type="time" aria-label="Fine" className="field !mt-0 !w-auto" value={end} onChange={(e) => setEnd(e.target.value)} />
          </div>
        )}
        {error && <p role="alert" className="text-imm-magenta-dark">{error}</p>}
        <button disabled={pending || !date} className="btn-secondary">Aggiungi eccezione</button>
      </form>
    </section>
  );
}
