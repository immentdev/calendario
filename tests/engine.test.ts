import { describe, expect, it } from "vitest";
import { computeSlots, type SlotParams } from "@/lib/availability/engine";

const weekdays9to18 = [1, 2, 3, 4, 5].map((weekday) => ({
  weekday,
  startMinute: 9 * 60,
  endMinute: 18 * 60,
}));

const base: SlotParams = {
  timezone: "Europe/Rome",
  rules: weekdays9to18,
  overrides: [],
  durationMin: 30,
  bufferBeforeMin: 0,
  bufferAfterMin: 0,
  minNoticeMin: 0,
  maxDaysAhead: 365,
  dailyLimit: null,
  capacity: 1,
  busy: [],
  sameEventBookings: [],
  now: new Date("2026-11-01T00:00:00Z"),
  from: "2026-12-01", // martedì
  to: "2026-12-01",
};

const run = (o: Partial<SlotParams>) => computeSlots({ ...base, ...o });
const starts = (o: Partial<SlotParams>) => run(o).map((s) => s.start);
const at = (iso: string) => new Date(iso);

describe("slot di base e fusi orari", () => {
  it("genera 18 slot da 30 minuti tra le 9 e le 18", () => {
    expect(run({})).toHaveLength(18);
  });

  it("converte l'ora a muro dell'host in UTC (inverno: UTC+1)", () => {
    const s = starts({});
    expect(s[0]).toBe("2026-12-01T08:00:00.000Z");
    expect(s.at(-1)).toBe("2026-12-01T16:30:00.000Z");
  });

  it("usa UTC+2 in estate", () => {
    const s = starts({ from: "2027-07-06", to: "2027-07-06", now: at("2027-06-01T00:00:00Z") });
    expect(s[0]).toBe("2027-07-06T07:00:00.000Z");
  });

  it("nessuno slot nel weekend", () => {
    expect(run({ from: "2026-12-05", to: "2026-12-06" })).toHaveLength(0);
  });

  it("un host a New York ha orari diversi in UTC dallo stesso 9-18", () => {
    const s = starts({ timezone: "America/New_York" });
    expect(s[0]).toBe("2026-12-01T14:00:00.000Z");
  });

  it("più finestre nello stesso giorno (pausa pranzo)", () => {
    const rules = [
      { weekday: 2, startMinute: 9 * 60, endMinute: 12 * 60 },
      { weekday: 2, startMinute: 14 * 60, endMinute: 17 * 60 },
    ];
    const s = run({ rules });
    expect(s).toHaveLength(12);
    expect(s.map((x) => x.start)).not.toContain("2026-12-01T12:00:00.000Z");
  });

  it("uno slot che non entra nella finestra non viene generato", () => {
    const rules = [{ weekday: 2, startMinute: 9 * 60, endMinute: 9 * 60 + 45 }];
    expect(run({ rules })).toHaveLength(1);
  });

  it("finestra fino a mezzanotte (1440)", () => {
    const rules = [{ weekday: 2, startMinute: 23 * 60, endMinute: 1440 }];
    const s = run({ rules, durationMin: 60 });
    expect(s).toHaveLength(1);
    expect(s[0].end).toBe("2026-12-01T23:00:00.000Z");
  });
});

describe("ora legale", () => {
  const night = [{ weekday: 0, startMinute: 0, endMinute: 5 * 60 }];

  it("passaggio all'ora legale (28/03/2027): la notte dura 4 ore, non 5", () => {
    const s = run({
      rules: night, durationMin: 60,
      from: "2027-03-28", to: "2027-03-28", now: at("2027-03-01T00:00:00Z"),
    });
    expect(s).toHaveLength(4);
  });

  it("passaggio all'ora solare (25/10/2026): la notte dura 6 ore, non 5", () => {
    const s = run({
      rules: night, durationMin: 60,
      from: "2026-10-25", to: "2026-10-25", now: at("2026-10-01T00:00:00Z"),
    });
    expect(s).toHaveLength(6);
  });

  it("le 9:00 locali restano le 9:00 locali dopo il cambio d'ora", () => {
    const before = starts({ from: "2027-03-26", to: "2027-03-26", now: at("2027-03-01T00:00:00Z") })[0];
    const after = starts({ from: "2027-03-29", to: "2027-03-29", now: at("2027-03-01T00:00:00Z") })[0];
    expect(before).toBe("2027-03-26T08:00:00.000Z"); // CET
    expect(after).toBe("2027-03-29T07:00:00.000Z"); // CEST
  });
});

describe("conflitti e buffer", () => {
  const busy = [{ start: at("2026-12-01T09:00:00Z"), end: at("2026-12-01T09:30:00Z") }]; // 10:00-10:30 Roma

  it("esclude gli slot che si sovrappongono a un impegno", () => {
    const s = starts({ busy });
    expect(s).not.toContain("2026-12-01T09:00:00.000Z");
    expect(s).toContain("2026-12-01T08:30:00.000Z");
    expect(s).toContain("2026-12-01T09:30:00.000Z");
  });

  it("slot adiacenti a un impegno restano liberi senza buffer", () => {
    expect(run({ busy })).toHaveLength(17);
  });

  it("il buffer dopo esclude lo slot che finisce attaccato all'impegno", () => {
    const s = starts({ busy, bufferAfterMin: 10 });
    expect(s).not.toContain("2026-12-01T08:30:00.000Z"); // 9:30-10:00 + 10' tocca le 10:00
  });

  it("il buffer prima esclude lo slot che inizia attaccato all'impegno", () => {
    const s = starts({ busy, bufferBeforeMin: 10 });
    expect(s).not.toContain("2026-12-01T09:30:00.000Z"); // parte alle 10:30, buffer dalle 10:20
  });

  it("con buffer la distanza minima è rispettata ma niente di più", () => {
    const s = starts({ busy, bufferBeforeMin: 10, bufferAfterMin: 10, stepMin: 15 });
    expect(s).toContain("2026-12-01T09:45:00.000Z"); // 10:45 locale, buffer dalle 10:35
    expect(s).not.toContain("2026-12-01T09:30:00.000Z");
  });
});

describe("preavviso e orizzonte", () => {
  it("preavviso minimo: niente slot prima di now + preavviso", () => {
    const s = starts({ now: at("2026-12-01T08:10:00Z"), minNoticeMin: 60 });
    expect(s[0]).toBe("2026-12-01T09:30:00.000Z");
  });

  it("orizzonte massimo", () => {
    const s = run({ from: "2026-12-01", to: "2026-12-31", now: at("2026-12-01T00:00:00Z"), maxDaysAhead: 3 });
    expect(new Set(s.map((x) => x.start.slice(0, 10))).size).toBeLessThanOrEqual(3);
    expect(s.at(-1)!.start < "2026-12-04T00:00").toBe(true);
  });
});

describe("eccezioni", () => {
  it("giorno bloccato", () => {
    expect(run({ overrides: [{ date: "2026-12-01", startMinute: null, endMinute: null }] })).toHaveLength(0);
  });

  it("orario speciale sostituisce le regole di quel giorno", () => {
    const s = run({ overrides: [{ date: "2026-12-01", startMinute: 15 * 60, endMinute: 16 * 60 }] });
    expect(s).toHaveLength(2);
    expect(s[0].start).toBe("2026-12-01T14:00:00.000Z");
  });

  it("orario speciale in un giorno senza regole (sabato lavorativo)", () => {
    const s = run({
      from: "2026-12-05", to: "2026-12-05",
      overrides: [{ date: "2026-12-05", startMinute: 10 * 60, endMinute: 11 * 60 }],
    });
    expect(s).toHaveLength(2);
  });
});

describe("limite giornaliero", () => {
  it("raggiunto il limite non ci sono più slot quel giorno", () => {
    const sameEventBookings = [{ start: at("2026-12-01T10:00:00Z"), attendeeCount: 1 }];
    expect(run({ dailyLimit: 1, sameEventBookings })).toHaveLength(0);
  });

  it("sotto il limite gli slot restano, meno quello occupato", () => {
    const sameEventBookings = [{ start: at("2026-12-01T10:00:00Z"), attendeeCount: 1 }];
    const s = starts({ dailyLimit: 2, sameEventBookings });
    expect(s).toHaveLength(17);
    expect(s).not.toContain("2026-12-01T10:00:00.000Z");
  });

  it("il limite conta per giorno locale dell'host, non per giorno UTC", () => {
    // 23:30 a Roma = 22:30 UTC dello stesso giorno; 00:30 locale del 2 dicembre = 23:30 UTC del 1.
    const sameEventBookings = [{ start: at("2026-12-01T23:30:00Z"), attendeeCount: 1 }];
    expect(run({ dailyLimit: 1, sameEventBookings })).toHaveLength(18);
  });
});

describe("eventi di gruppo (webinar)", () => {
  const group = { capacity: 3, durationMin: 60 };
  const rules = [{ weekday: 2, startMinute: 15 * 60, endMinute: 17 * 60 }]; // 15-17 Roma

  it("slot libero: tutti i posti disponibili", () => {
    const s = run({ ...group, rules });
    expect(s).toHaveLength(2);
    expect(s[0].seatsLeft).toBe(3);
  });

  it("slot già avviato con posti liberi resta prenotabile e mostra i posti rimasti", () => {
    const s = run({ ...group, rules, sameEventBookings: [{ start: at("2026-12-01T14:00:00Z"), attendeeCount: 2 }] });
    const joined = s.find((x) => x.start === "2026-12-01T14:00:00.000Z");
    expect(joined?.seatsLeft).toBe(1);
  });

  it("slot pieno sparisce", () => {
    const s = starts({ ...group, rules, sameEventBookings: [{ start: at("2026-12-01T14:00:00Z"), attendeeCount: 3 }] });
    expect(s).not.toContain("2026-12-01T14:00:00.000Z");
  });

  it("slot di webinar che si sovrappone a un altro webinar già avviato è escluso", () => {
    const s = starts({
      ...group, rules, stepMin: 30,
      sameEventBookings: [{ start: at("2026-12-01T14:00:00Z"), attendeeCount: 1 }],
    });
    expect(s).not.toContain("2026-12-01T14:30:00.000Z");
  });

  it("un impegno sul calendario dell'host blocca anche lo slot già avviato", () => {
    const s = starts({
      ...group, rules,
      sameEventBookings: [{ start: at("2026-12-01T14:00:00Z"), attendeeCount: 1 }],
      busy: [{ start: at("2026-12-01T14:00:00Z"), end: at("2026-12-01T14:30:00Z") }],
    });
    expect(s).not.toContain("2026-12-01T14:00:00.000Z");
  });

  it("il limite giornaliero non impedisce di aggiungere iscritti a uno slot esistente", () => {
    const s = starts({
      ...group, rules, dailyLimit: 1,
      sameEventBookings: [{ start: at("2026-12-01T14:00:00Z"), attendeeCount: 1 }],
    });
    expect(s).toEqual(["2026-12-01T14:00:00.000Z"]);
  });
});
