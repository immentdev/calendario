"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type Field = { key: string; label: string; type: "text" | "textarea" | "select" | "checkbox"; required: boolean; options?: string[] };
type Slot = { start: string; end: string; seatsLeft: number };

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayKey = (iso: string, tz: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
const timeLabel = (iso: string, tz: string) =>
  new Intl.DateTimeFormat("it-IT", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

const ERRORS: Record<string, string> = {
  slot_unavailable: "Questo orario è stato appena prenotato. Scegline un altro.",
  already_booked: "Risulti già iscritto a questo appuntamento.",
  too_many: "Hai già troppe prenotazioni attive con questa persona.",
  calendar: "Non riusciamo a confermare l'appuntamento sul calendario. Riprova tra poco.",
  not_found: "Questo evento non è più disponibile.",
  not_active: "Questa prenotazione non è più modificabile.",
  not_reschedulable: "Questo appuntamento non può essere spostato.",
};

export function BookingClient(props: {
  hostSlug: string;
  eventSlug: string;
  hostTimezone: string;
  group: boolean;
  fields: Field[];
  /** Eventi di team: come vengono assegnate le prenotazioni e chi c'è nel team. */
  mode?: "solo" | "round_robin" | "collective" | "host_choice";
  hosts?: { slug: string; name: string }[];
  /** Riprogrammazione di un evento "host a scelta": la persona già scelta. */
  pick?: string;
  /** Riprogrammazione: si sceglie solo il nuovo orario, i dati sono già noti. */
  reschedule?: { token: string };
  /** Colonna di sinistra (evento, chi, durata), resa dal server. */
  info: React.ReactNode;
}) {
  const router = useRouter();
  const [tz, setTz] = useState("Europe/Rome");
  const [month, setMonth] = useState(() => {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), 1);
  });
  const [chosen, setChosen] = useState<string | null>(props.pick ?? null);
  const needsPick = props.mode === "host_choice";
  const pick = needsPick ? chosen : null;
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [day, setDay] = useState<string | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [pending, setPending] = useState<Slot | null>(null); // orario toccato, in attesa di "Avanti"
  const slotsRef = useRef<HTMLElement>(null);
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  // Se il primo mese mostrato è vuoto si passa da soli al primo con disponibilità (max 3 mesi).
  const userNavigated = useRef(false);
  const autoAdvances = useRef(0);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Fuso del visitatore (solo nel browser).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTz(Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Rome");
  }, []);

  // Slot del mese visibile: l'API ragiona in giorni dell'host, quindi aggiungo un giorno di margine.
  useEffect(() => {
    if (needsPick && !pick) return; // finché non si sceglie la persona non c'è nulla da caricare
    let cancelled = false;
    const from = new Date(month.getFullYear(), month.getMonth(), 0);
    const to = new Date(month.getFullYear(), month.getMonth() + 1, 1);
    const q = new URLSearchParams({ host: props.hostSlug, event: props.eventSlug, from: ymd(from), to: ymd(to) });
    if (pick) q.set("pick", pick);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSlots(null);
    setLoadError(false);
    fetch(`/api/slots?${q}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r)))
      .then((d: { slots: Slot[] }) => {
        if (cancelled) return;
        // Conta solo gli slot di oggi o futuri che cadono nel mese mostrato (la richiesta ha un giorno di margine per lato).
        const prefix = `${month.getFullYear()}-${pad(month.getMonth() + 1)}`;
        const todayKey = ymd(new Date());
        const visible = d.slots.filter((x) => {
          const k = dayKey(x.start, tz);
          return k.startsWith(prefix) && k >= todayKey;
        });
        if (visible.length === 0 && !userNavigated.current && autoAdvances.current < 3) {
          autoAdvances.current++;
          setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1));
          return;
        }
        setSlots(d.slots);
      })
      .catch(() => !cancelled && setLoadError(true));
    return () => {
      cancelled = true;
    };
  }, [month, tz, props.hostSlug, props.eventSlug, needsPick, pick]);

  const byDay = useMemo(() => {
    const m = new Map<string, Slot[]>();
    for (const s of slots ?? []) {
      const k = dayKey(s.start, tz);
      m.set(k, [...(m.get(k) ?? []), s]);
    }
    return m;
  }, [slots, tz]);

  const monthLabel = new Intl.DateTimeFormat("it-IT", { month: "long", year: "numeric" }).format(month);
  const firstWeekday = (month.getDay() + 6) % 7; // lunedì = 0
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const today = ymd(new Date());

  const zones = useMemo(() => {
    const all = Intl.supportedValuesOf("timeZone");
    return all.includes(tz) ? all : [tz, ...all];
  }, [tz]);

  function pickDay(key: string) {
    setDay(key);
    setPending(null);
    // Su mobile gli orari stanno sotto il calendario: li porto in vista.
    if (window.innerWidth < 768) setTimeout(() => slotsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!slot) return;
    setBusy(true);
    setFormError(null);
    setFieldErrors({});
    try {
      const res = await fetch(props.reschedule ? "/api/bookings/reschedule" : "/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          props.reschedule
            ? { token: props.reschedule.token, start: slot.start }
            : { host: props.hostSlug, event: props.eventSlug, pick: pick ?? undefined, start: slot.start, name, email, answers: values, website, timezone: tz },
        ),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) return router.push(`/b/${data.manageToken}`);
      if (res.status === 422 && data.fields) {
        setFieldErrors(data.fields);
        setFormError("Controlla i campi evidenziati.");
      } else {
        setFormError(ERRORS[data.error] ?? "Qualcosa è andato storto. Riprova.");
        if (data.error === "slot_unavailable") {
          setSlot(null);
          setMonth(new Date(month)); // ricarica gli slot
        }
      }
    } catch {
      setFormError("Connessione assente. Riprova.");
    } finally {
      setBusy(false);
    }
  }

  const input = "field";
  const step = slot ? "form" : day ? "slots" : "date";
  const width = step === "slots" ? "max-w-[1060px] md:grid-cols-[17rem_1fr_16rem]" : step === "form" ? "max-w-[900px] md:grid-cols-[17rem_1fr]" : "max-w-[700px] md:grid-cols-[17rem_1fr]";
  const fmtDay = (iso: string) => new Intl.DateTimeFormat("it-IT", { timeZone: tz, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(iso));

  const left = (
    <div className="border-b border-imm-neutral-mid p-6 md:border-b-0 md:border-r">
      {props.info}
      {slot && (
        <div className="mt-4 space-y-2 text-sm font-semibold text-imm-blue-mid">
          <p>{timeLabel(slot.start, tz)} – {timeLabel(slot.end, tz)}, {fmtDay(slot.start)}</p>
          <p className="font-normal">{tz}</p>
        </div>
      )}
    </div>
  );

  const shell = (children: React.ReactNode) => (
    <main className="cal-page mx-auto w-full px-4 py-6 sm:py-14">
      <div className={`card mx-auto grid w-full ${width}`}>
        {left}
        {children}
      </div>
    </main>
  );

  if (needsPick && !pick) {
    return shell(
      <section aria-label="Scegli con chi" className="p-6">
        <h2 className="text-lg font-bold">Con chi vuoi parlare?</h2>
        <ul className="mt-4 grid gap-3 sm:grid-cols-2">
          {(props.hosts ?? []).map((h) => (
            <li key={h.slug}>
              <button type="button" className="btn-secondary w-full !justify-start gap-3 !py-3 font-semibold" onClick={() => { autoAdvances.current = 0; userNavigated.current = false; setChosen(h.slug); }}>
                <span aria-hidden className="grid size-8 place-items-center rounded-full bg-imm-blue/10 text-xs font-bold text-imm-blue">{h.name.split(" ").map((w) => w[0]).slice(0, 2).join("").toUpperCase()}</span>
                {h.name}
              </button>
            </li>
          ))}
        </ul>
      </section>,
    );
  }

  const monthNav = (delta: number) => { userNavigated.current = true; setDay(null); setPending(null); setMonth(new Date(month.getFullYear(), month.getMonth() + delta, 1)); };
  const isFirstMonth = month <= new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const arrow = "grid size-10 place-items-center rounded-full text-imm-blue hover:bg-imm-blue/10 disabled:text-imm-blue-dark/30 disabled:hover:bg-transparent";

  if (slot) {
    return shell(
      <section aria-label="Inserisci i tuoi dati" className="p-6">
        <h2 className="text-lg font-bold">{props.reschedule ? "Conferma il nuovo orario" : "Inserisci i dettagli"}</h2>
        <form onSubmit={submit} className="mt-4 max-w-md space-y-4" noValidate>
          {!props.reschedule && <>
          <label className="block text-sm font-semibold">Nome e cognome *
            <input className={input} value={name} onChange={(e) => setName(e.target.value)} required autoComplete="name" />
            {fieldErrors.name && <span className="text-xs font-normal text-imm-magenta-dark">{fieldErrors.name}</span>}
          </label>
          <label className="block text-sm font-semibold">Email *
            <input className={input} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
            {fieldErrors.email && <span className="text-xs font-normal text-imm-magenta-dark">{fieldErrors.email}</span>}
          </label>
          {props.fields.map((f) => (
            <label key={f.key} className="block text-sm font-semibold">
              {f.type === "checkbox" ? (
                <span className="flex items-center gap-2 font-normal">
                  <input type="checkbox" checked={values[f.key] === true} onChange={(e) => setValues({ ...values, [f.key]: e.target.checked })} />
                  {f.label}{f.required && " *"}
                </span>
              ) : (
                <>
                  {f.label}{f.required && " *"}
                  {f.type === "textarea" ? (
                    <textarea className={input} rows={3} value={(values[f.key] as string) ?? ""} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
                  ) : f.type === "select" ? (
                    <select className={input} value={(values[f.key] as string) ?? ""} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}>
                      <option value="">Seleziona…</option>
                      {f.options?.map((o) => <option key={o}>{o}</option>)}
                    </select>
                  ) : (
                    <input className={input} value={(values[f.key] as string) ?? ""} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
                  )}
                </>
              )}
              {fieldErrors[f.key] && <span className="text-xs font-normal text-imm-magenta-dark">{fieldErrors[f.key]}</span>}
            </label>
          ))}
          </>}
          {/* Honeypot: nascosto a persone e screen reader. */}
          <div aria-hidden="true" className="absolute -left-[9999px]">
            <input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
          </div>
          {formError && <p role="alert" className="text-sm text-imm-magenta-dark">{formError}</p>}
          <div className="flex items-center gap-4">
            <button disabled={busy} className="btn-primary !rounded-full !px-6">
              {busy ? "Conferma in corso…" : props.reschedule ? "Conferma il nuovo orario" : props.group ? "Iscriviti" : "Conferma evento"}
            </button>
            <button type="button" className="link text-sm" onClick={() => setSlot(null)}>Cambia orario</button>
          </div>
        </form>
      </section>,
    );
  }

  return shell(
    <>
      <section aria-label="Scegli data e ora" className="p-6">
        {needsPick && !props.reschedule && (
          <p className="mb-3 text-sm">
            Con <strong>{props.hosts?.find((h) => h.slug === pick)?.name}</strong>{" "}
            <button type="button" className="link" onClick={() => { setChosen(null); setSlots(null); setDay(null); }}>cambia persona</button>
          </p>
        )}
        <h2 className="text-lg font-bold">Scegli data e ora</h2>
        <div className="mt-4 flex items-center justify-between">
          <p className="font-semibold capitalize">{monthLabel}</p>
          <div className="flex gap-1">
            <button type="button" aria-label="Mese precedente" className={arrow} disabled={isFirstMonth} onClick={() => monthNav(-1)}>‹</button>
            <button type="button" aria-label="Mese successivo" className={arrow} onClick={() => monthNav(1)}>›</button>
          </div>
        </div>
        <div className="mt-2 grid grid-cols-7 text-center text-[11px] font-semibold tracking-wide text-imm-blue-mid">
          {["LUN", "MAR", "MER", "GIO", "VEN", "SAB", "DOM"].map((d) => <div key={d}>{d}</div>)}
        </div>
        <div className="mt-2 grid grid-cols-7 gap-y-1.5">
          {Array.from({ length: firstWeekday }).map((_, i) => <div key={`e${i}`} />)}
          {Array.from({ length: daysInMonth }).map((_, i) => {
            const key = `${month.getFullYear()}-${pad(month.getMonth() + 1)}-${pad(i + 1)}`;
            const available = (byDay.get(key)?.length ?? 0) > 0 && key >= today;
            const selected = day === key;
            return (
              <button key={key} type="button" disabled={!available} onClick={() => pickDay(key)}
                aria-pressed={selected}
                aria-label={new Intl.DateTimeFormat("it-IT", { weekday: "long", day: "numeric", month: "long" }).format(new Date(`${key}T12:00:00`))}
                className={`relative mx-auto grid size-10 place-items-center rounded-full text-sm sm:size-12 ${selected ? "bg-imm-blue font-bold text-white" : available ? "bg-imm-blue/10 font-bold text-imm-blue hover:bg-imm-blue/20" : "text-imm-blue-dark/40"}`}>
                {i + 1}
                {key === today && <span aria-hidden className="absolute bottom-1.5 size-1 rounded-full bg-current" />}
              </button>
            );
          })}
        </div>
        {slots === null && !loadError && <p className="mt-4 text-sm text-imm-blue-mid">Caricamento disponibilità…</p>}
        {loadError && <p role="alert" className="mt-4 text-sm text-imm-magenta-dark">Non riusciamo a caricare le disponibilità. Riprova tra poco.</p>}
        {slots?.length === 0 && <p className="mt-4 text-sm text-imm-blue-mid">Nessuna disponibilità in questo mese.</p>}
        <label className="mt-6 block text-sm font-semibold">Fuso orario
          <select className="field !mt-1" value={tz} onChange={(e) => { setTz(e.target.value); setDay(null); setPending(null); }}>
            {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}</option>)}
          </select>
        </label>
      </section>

      {day && (
        <section ref={slotsRef} aria-label="Orari disponibili" className="border-t border-imm-neutral-mid p-6 md:border-l md:border-t-0">
          <h2 className="font-semibold first-letter:uppercase">
            {new Intl.DateTimeFormat("it-IT", { weekday: "long", day: "numeric", month: "long" }).format(new Date(`${day}T12:00:00`))}
          </h2>
          <ul className="thin-scroll mt-4 max-h-[26rem] space-y-2 overflow-y-auto pr-1">
            {(byDay.get(day) ?? []).map((s) => (
              <li key={s.start}>
                {pending?.start === s.start ? (
                  <div className="grid grid-cols-2 gap-2">
                    <span className="grid place-items-center rounded-lg bg-imm-blue-dark/70 py-3 text-sm font-bold text-white">{timeLabel(s.start, tz)}</span>
                    <button type="button" onClick={() => setSlot(s)} className="btn-primary !py-3 font-bold">Avanti</button>
                  </div>
                ) : (
                  <button type="button" onClick={() => setPending(s)} className="w-full rounded-lg border border-imm-blue py-3 text-sm font-bold text-imm-blue hover:border-2">
                    {timeLabel(s.start, tz)}
                    {props.group && <span className="ml-2 font-normal text-imm-blue-mid">{s.seatsLeft} posti</span>}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>,
  );
}
