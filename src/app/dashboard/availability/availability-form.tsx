"use client";

import { useState, useTransition } from "react";
import { saveAvailabilityAction } from "../setup-actions";

type Win = { start: string; end: string };
// Lunedì per primo; l'indice è quello del DB (0 = domenica).
const DAYS: { index: number; label: string }[] = [
  { index: 1, label: "Lunedì" }, { index: 2, label: "Martedì" }, { index: 3, label: "Mercoledì" },
  { index: 4, label: "Giovedì" }, { index: 5, label: "Venerdì" }, { index: 6, label: "Sabato" }, { index: 0, label: "Domenica" },
];

export function AvailabilityForm({ initialWeekly, initialTimezone, timezones }: { initialWeekly: Win[][]; initialTimezone: string; timezones: string[] }) {
  const [weekly, setWeekly] = useState<Win[][]>(initialWeekly);
  const [tz, setTz] = useState(initialTimezone);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const setDay = (d: number, wins: Win[]) => setWeekly((w) => w.map((x, i) => (i === d ? wins : x)));
  const update = (d: number, i: number, patch: Partial<Win>) => setDay(d, weekly[d].map((w, j) => (j === i ? { ...w, ...patch } : w)));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setErrors({}); setMsg(null);
    start(async () => {
      const r = await saveAvailabilityAction({ timezone: tz, weekly });
      if (r.ok) setMsg({ ok: true, text: "Disponibilità salvata." });
      else { setErrors(r.fields ?? {}); setMsg({ ok: false, text: r.error ?? "Controlla i campi evidenziati." }); }
    });
  }

  return (
    <form onSubmit={submit} className="mt-6 space-y-5">
      <label className="block text-sm font-medium">Fuso orario
        <select className="field" value={tz} onChange={(e) => setTz(e.target.value)}>
          {(timezones.includes(tz) ? timezones : [tz, ...timezones]).map((z) => <option key={z}>{z}</option>)}
        </select>
        {errors.timezone && <span role="alert" className="mt-1 block text-xs text-imm-magenta-dark">{errors.timezone}</span>}
      </label>

      <div className="card divide-y divide-imm-neutral-mid">
        {DAYS.map(({ index, label }) => (
          <div key={index} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start">
            <div className="w-28 pt-2 text-sm font-semibold">{label}</div>
            <div className="flex-1 space-y-2">
              {weekly[index].length === 0 && <div className="pt-2 text-sm text-imm-blue-mid">Non disponibile</div>}
              {weekly[index].map((w, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input type="time" aria-label={`${label}, inizio`} className="field !mt-0 !w-auto" value={w.start} onChange={(e) => update(index, i, { start: e.target.value })} />
                  <span>–</span>
                  <input type="time" aria-label={`${label}, fine`} className="field !mt-0 !w-auto" value={w.end === "24:00" ? "23:59" : w.end} onChange={(e) => update(index, i, { end: e.target.value })} />
                  <button type="button" className="link text-sm" aria-label={`Rimuovi fascia di ${label}`} onClick={() => setDay(index, weekly[index].filter((_, j) => j !== i))}>Rimuovi</button>
                </div>
              ))}
              {errors[`day.${index}`] && <p role="alert" className="text-xs text-imm-magenta-dark">{errors[`day.${index}`]}</p>}
              <button type="button" className="link text-sm" onClick={() => setDay(index, [...weekly[index], weekly[index].length ? { start: "14:00", end: "18:00" } : { start: "09:00", end: "18:00" }])}>
                Aggiungi fascia
              </button>
            </div>
          </div>
        ))}
      </div>

      {msg && <p role="status" className={`text-sm ${msg.ok ? "" : "text-imm-magenta-dark"}`}>{msg.text}</p>}
      <button disabled={pending} className="btn-primary">{pending ? "Salvo…" : "Salva disponibilità"}</button>
    </form>
  );
}
