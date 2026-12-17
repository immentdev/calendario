"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveEventAction } from "../../setup-actions";

type FieldType = "text" | "textarea" | "select" | "checkbox";
export type EventFormValues = {
  title: string; slug: string; description: string; kind: "one_to_one" | "group"; capacity: number; durationMin: number;
  bufferBeforeMin: number; bufferAfterMin: number; minNoticeHours: number; maxDaysAhead: number; dailyLimit: string; active: boolean;
  customFields: { key?: string; label: string; type: FieldType; required: boolean; options: string }[];
  teamId: string | null;
  mode: "solo" | "round_robin" | "collective" | "host_choice";
  rrStrategy: "balanced" | "priority";
  hostIds: string[];
};
export type TeamInfo = { id: string; name: string; slug: string; members: { userId: string; name: string; connected: boolean }[] };

const slugify = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

export function EventForm({ id, hostSlug, team, initial }: { id: string | null; hostSlug: string; team: TeamInfo | null; initial: EventFormValues }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [slugTouched, setSlugTouched] = useState(id !== null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const set = <K extends keyof EventFormValues>(k: K, val: EventFormValues[K]) => setV((p) => ({ ...p, [k]: val }));
  const err = (k: string) => errors[k] && <span role="alert" className="mt-1 block text-xs text-imm-magenta-dark">{errors[k]}</span>;
  const num = (k: keyof EventFormValues) => (e: React.ChangeEvent<HTMLInputElement>) => set(k, e.target.value === "" ? (0 as never) : (Number(e.target.value) as never));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setErrors({}); setFormError(null);
    start(async () => {
      const r = await saveEventAction(id, {
        ...v,
        dailyLimit: v.dailyLimit === "" ? null : Number(v.dailyLimit),
        customFields: v.customFields.map((f) => ({
          key: f.key, label: f.label, type: f.type, required: f.required,
          options: f.type === "select" ? f.options.split(",").map((o) => o.trim()).filter(Boolean) : undefined,
        })),
      });
      if (r.ok) return router.push(team ? `/dashboard/teams/${team.id}` : "/dashboard/events");
      if (r.fields) { setErrors(r.fields); setFormError("Controlla i campi evidenziati."); } else setFormError(r.error ?? "Errore");
    });
  }

  const setField = (i: number, patch: Partial<EventFormValues["customFields"][number]>) =>
    set("customFields", v.customFields.map((f, j) => (j === i ? { ...f, ...patch } : f)));

  return (
    <form onSubmit={submit} className="mt-6 space-y-5" noValidate>
      <label className="block text-sm font-medium">Titolo
        <input className="field" value={v.title} onChange={(e) => { set("title", e.target.value); if (!slugTouched) set("slug", slugify(e.target.value)); }} />
        {err("title")}
      </label>
      <label className="block text-sm font-medium">Indirizzo della pagina
        <div className="mt-1 flex items-center gap-1 text-sm font-normal text-imm-blue-mid">
          <span className="shrink-0 whitespace-nowrap">/{hostSlug}/</span>
          <input className="field !mt-0" value={v.slug} onChange={(e) => { setSlugTouched(true); set("slug", e.target.value.toLowerCase()); }} />
        </div>
        {err("slug")}
      </label>
      <label className="block text-sm font-medium">Descrizione <span className="font-normal text-imm-blue-mid">(la vede chi prenota)</span>
        <textarea className="field" rows={3} value={v.description} onChange={(e) => set("description", e.target.value)} />
        {err("description")}
      </label>

      {team && (
        <fieldset className="space-y-3 text-sm">
          <legend className="font-medium">Come assegniamo le prenotazioni</legend>
          {([
            ["round_robin", "Round robin", "Chi prenota sceglie un orario e noi assegniamo la persona del team libera in quel momento."],
            ["collective", "Collettivo", "Partecipano tutte le persone scelte insieme: si offrono solo gli orari liberi per tutte."],
            ["host_choice", "Host a scelta", "Chi prenota sceglie prima con chi parlare, poi l'orario."],
          ] as const).map(([m, title, help]) => (
            <label key={m} className="flex items-start gap-2">
              <input type="radio" name="mode" className="mt-1" checked={v.mode === m} onChange={() => set("mode", m)} />
              <span><span className="font-medium">{title}</span><br /><span className="text-imm-blue-mid">{help}</span></span>
            </label>
          ))}
          {err("mode")}
          {v.mode === "round_robin" && (
            <div className="ml-6 space-y-1">
              <label className="flex items-center gap-2"><input type="radio" name="rr" checked={v.rrStrategy === "balanced"} onChange={() => set("rrStrategy", "balanced")} /> Distribuisci in modo equo (a chi ha meno appuntamenti)</label>
              <label className="flex items-center gap-2"><input type="radio" name="rr" checked={v.rrStrategy === "priority"} onChange={() => set("rrStrategy", "priority")} /> In ordine di priorità (Anna prima, poi Bruno…)</label>
            </div>
          )}
          <div>
            <div className="font-medium">Chi partecipa</div>
            <ul className="mt-1 space-y-1">
              {team.members.map((m) => (
                <li key={m.userId}>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={v.hostIds.includes(m.userId)}
                      onChange={(e) => set("hostIds", e.target.checked ? [...v.hostIds, m.userId] : v.hostIds.filter((x) => x !== m.userId))} />
                    {m.name}
                    {!m.connected && <span className="text-xs text-imm-magenta-dark">· calendario non collegato: non riceverà prenotazioni</span>}
                  </label>
                </li>
              ))}
            </ul>
            {err("hostIds")}
          </div>
        </fieldset>
      )}

      {!team && <fieldset className="text-sm">
        <legend className="font-medium">Tipo</legend>
        <div className="mt-1 flex flex-wrap gap-4">
          <label className="flex items-center gap-2"><input type="radio" name="kind" checked={v.kind === "one_to_one"} onChange={() => set("kind", "one_to_one")} /> Individuale (un ospite per slot)</label>
          <label className="flex items-center gap-2"><input type="radio" name="kind" checked={v.kind === "group"} onChange={() => set("kind", "group")} /> Di gruppo (webinar)</label>
        </div>
        {v.kind === "group" && (
          <label className="mt-3 block font-medium">Posti disponibili
            <input className="field max-w-32" type="number" min={1} value={v.capacity} onChange={num("capacity")} />
            {err("capacity")}
          </label>
        )}
      </fieldset>}

      <div className="grid grid-cols-2 gap-4 text-sm font-medium sm:grid-cols-3">
        <label>Durata (minuti)<input className="field" type="number" min={5} value={v.durationMin} onChange={num("durationMin")} />{err("durationMin")}</label>
        <label>Buffer prima (min)<input className="field" type="number" min={0} value={v.bufferBeforeMin} onChange={num("bufferBeforeMin")} />{err("bufferBeforeMin")}</label>
        <label>Buffer dopo (min)<input className="field" type="number" min={0} value={v.bufferAfterMin} onChange={num("bufferAfterMin")} />{err("bufferAfterMin")}</label>
        <label>Preavviso minimo (ore)<input className="field" type="number" min={0} step="0.5" value={v.minNoticeHours} onChange={num("minNoticeHours")} />{err("minNoticeHours")}</label>
        <label>Prenotabile fino a (giorni)<input className="field" type="number" min={1} value={v.maxDaysAhead} onChange={num("maxDaysAhead")} />{err("maxDaysAhead")}</label>
        <label>Limite al giorno<input className="field" type="number" min={1} placeholder="nessuno" value={v.dailyLimit} onChange={(e) => set("dailyLimit", e.target.value)} />{err("dailyLimit")}</label>
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">Domande a chi prenota</legend>
        {v.customFields.map((f, i) => (
          <div key={i} className="card space-y-2 p-3 text-sm">
            <div className="flex flex-wrap gap-2">
              <input className="field !mt-0 min-w-48 flex-1" aria-label="Domanda" placeholder="Es. Nome della startup" value={f.label} onChange={(e) => setField(i, { label: e.target.value })} />
              <select className="field !mt-0 !w-auto" aria-label="Tipo di risposta" value={f.type} onChange={(e) => setField(i, { type: e.target.value as FieldType })}>
                <option value="text">Testo breve</option><option value="textarea">Testo lungo</option><option value="select">Scelta</option><option value="checkbox">Sì / no</option>
              </select>
            </div>
            {f.type === "select" && <input className="field" aria-label="Scelte" placeholder="Scelte separate da virgola: Idea, MVP, Crescita" value={f.options} onChange={(e) => setField(i, { options: e.target.value })} />}
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2"><input type="checkbox" checked={f.required} onChange={(e) => setField(i, { required: e.target.checked })} /> Obbligatoria</label>
              <button type="button" className="link" onClick={() => set("customFields", v.customFields.filter((_, j) => j !== i))}>Rimuovi</button>
            </div>
            {err(`customFields.${i}`)}{err(`customFields.${i}.label`)}
          </div>
        ))}
        {v.customFields.length < 12 && (
          <button type="button" className="btn-secondary" onClick={() => set("customFields", [...v.customFields, { label: "", type: "text", required: false, options: "" }])}>Aggiungi una domanda</button>
        )}
        {err("customFields")}
      </fieldset>

      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.active} onChange={(e) => set("active", e.target.checked)} /> Evento attivo (se lo disattivi la pagina smette di accettare prenotazioni)</label>

      {formError && <p role="alert" className="text-sm text-imm-magenta-dark">{formError}</p>}
      <div className="flex items-center gap-3">
        <button disabled={pending} className="btn-primary">{pending ? "Salvo…" : "Salva"}</button>
        <button type="button" className="link text-sm" onClick={() => router.push("/dashboard/events")}>Annulla</button>
      </div>
    </form>
  );
}
