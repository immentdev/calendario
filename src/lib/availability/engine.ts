import { DateTime } from "luxon";

/**
 * Motore di disponibilità: funzione pura, nessun accesso a DB o rete.
 * Riceve regole, impegni già presi e parametri dell'evento, restituisce gli slot prenotabili.
 * Tutti gli orari delle regole sono "ora a muro" nel fuso dell'host; gli slot escono in UTC.
 */

export type Rule = { weekday: number; startMinute: number; endMinute: number }; // 0 = domenica
/** Senza orari = giorno bloccato; con orari = sostituisce le regole di quel giorno. */
export type Override = { date: string; startMinute: number | null; endMinute: number | null };
export type Interval = { start: Date; end: Date };
export type SameEventBooking = { start: Date; attendeeCount: number };

export type SlotParams = {
  timezone: string;
  rules: Rule[];
  overrides: Override[];
  durationMin: number;
  /** Distanza tra l'inizio di due slot consecutivi. Default: la durata. */
  stepMin?: number;
  bufferBeforeMin: number;
  bufferAfterMin: number;
  minNoticeMin: number;
  maxDaysAhead: number;
  dailyLimit: number | null;
  capacity: number;
  /** Impegni di altri eventi e del calendario Google, già allargati dai rispettivi buffer. */
  busy: Interval[];
  /** Prenotazioni confermate di QUESTO tipo di evento (per posti dei webinar e limite giornaliero). */
  sameEventBookings: SameEventBooking[];
  now: Date;
  /** Date locali dell'host, YYYY-MM-DD, estremi inclusi. */
  from: string;
  to: string;
};

export type Slot = { start: string; end: string; seatsLeft: number };

const MIN = 60_000;

const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;

/** Minuti dalla mezzanotte locale -> istante. 1440 = mezzanotte del giorno dopo. */
function localInstant(day: DateTime, minute: number): Date {
  if (minute >= 1440) return day.plus({ days: 1 }).startOf("day").toJSDate();
  return day
    .set({ hour: Math.floor(minute / 60), minute: minute % 60, second: 0, millisecond: 0 })
    .toJSDate();
}

function windowsForDay(day: DateTime, rules: Rule[], overrides: Override[]) {
  const iso = day.toISODate()!;
  const todays = overrides.filter((o) => o.date === iso);
  if (todays.length > 0) {
    return todays
      .filter((o) => o.startMinute !== null && o.endMinute !== null)
      .map((o) => ({ startMinute: o.startMinute!, endMinute: o.endMinute! }));
  }
  const weekday = day.weekday % 7; // luxon: 1=lun…7=dom -> 0=dom
  return rules.filter((r) => r.weekday === weekday);
}

export function computeSlots(p: SlotParams): Slot[] {
  const step = p.stepMin ?? p.durationMin;
  const earliest = p.now.getTime() + p.minNoticeMin * MIN;
  const latest = p.now.getTime() + p.maxDaysAhead * 24 * 60 * MIN;

  const own: Interval[] = [];
  const joinable = new Map<number, number>(); // start ms -> posti rimasti
  for (const b of p.sameEventBookings) {
    if (p.capacity > 1) {
      // Un posto in più sullo stesso slot di un webinar: non è un impegno, finché ci sono posti.
      joinable.set(b.start.getTime(), p.capacity - b.attendeeCount);
    }
    own.push({
      start: new Date(b.start.getTime() - p.bufferBeforeMin * MIN),
      end: new Date(b.start.getTime() + (p.durationMin + p.bufferAfterMin) * MIN),
    });
  }

  const bookingsOnDay = (iso: string) =>
    p.sameEventBookings.filter(
      (b) => DateTime.fromJSDate(b.start, { zone: p.timezone }).toISODate() === iso,
    ).length;

  const slots: Slot[] = [];
  let day = DateTime.fromISO(p.from, { zone: p.timezone }).startOf("day");
  const last = DateTime.fromISO(p.to, { zone: p.timezone }).startOf("day");

  for (; day <= last; day = day.plus({ days: 1 }).startOf("day")) {
    const iso = day.toISODate()!;
    const limitReached = p.dailyLimit !== null && bookingsOnDay(iso) >= p.dailyLimit;

    for (const w of windowsForDay(day, p.rules, p.overrides)) {
      const winStart = localInstant(day, w.startMinute).getTime();
      const winEnd = localInstant(day, w.endMinute).getTime();

      for (let t = winStart; t + p.durationMin * MIN <= winEnd; t += step * MIN) {
        if (t < earliest || t > latest) continue;
        const slot: Interval = { start: new Date(t), end: new Date(t + p.durationMin * MIN) };

        const seats = joinable.get(t);
        if (seats !== undefined) {
          // Slot di webinar già avviato: si può entrare solo se c'è posto.
          if (seats <= 0) continue;
          if (p.busy.some((b) => overlaps(slot, b))) continue;
          slots.push({ start: slot.start.toISOString(), end: slot.end.toISOString(), seatsLeft: seats });
          continue;
        }

        if (limitReached) continue;
        const withBuffers: Interval = {
          start: new Date(t - p.bufferBeforeMin * MIN),
          end: new Date(t + (p.durationMin + p.bufferAfterMin) * MIN),
        };
        if (p.busy.some((b) => overlaps(withBuffers, b))) continue;
        if (own.some((b) => overlaps(withBuffers, b))) continue;
        slots.push({ start: slot.start.toISOString(), end: slot.end.toISOString(), seatsLeft: p.capacity });
      }
    }
  }

  // Finestre sovrapposte o duplicate: un solo slot per istante, in ordine.
  const unique = new Map(slots.map((s) => [s.start, s]));
  return [...unique.values()].sort((a, b) => a.start.localeCompare(b.start));
}
