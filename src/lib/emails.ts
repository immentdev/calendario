import type { Mail } from "./mail";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type EmailCtx = {
  to: string;
  guestName: string;
  hostName: string;
  eventTitle: string;
  start: Date;
  end: Date;
  /** Fuso in cui mostrare gli orari al destinatario. */
  timezone: string;
  meetUrl: string | null;
  manageUrl: string | null;
};

export function formatWhen(start: Date, end: Date, timezone: string): string {
  const day = new Intl.DateTimeFormat("it-IT", {
    timeZone: timezone, weekday: "long", day: "numeric", month: "long", year: "numeric",
  }).format(start);
  const t = (d: Date) => new Intl.DateTimeFormat("it-IT", { timeZone: timezone, hour: "2-digit", minute: "2-digit" }).format(d);
  return `${day}, ${t(start)}–${t(end)} (${timezone})`;
}

function layout(title: string, intro: string, c: EmailCtx, extra: { label: string; url: string }[]): { text: string; html: string } {
  const when = formatWhen(c.start, c.end, c.timezone);
  const links = [
    ...(c.meetUrl ? [{ label: "Videochiamata Google Meet", url: c.meetUrl }] : []),
    ...extra,
  ];
  const text = [
    `Ciao ${c.guestName},`, "", intro, "",
    `Evento: ${c.eventTitle} con ${c.hostName}`,
    `Quando: ${when}`,
    ...links.map((l) => `${l.label}: ${l.url}`),
    "", "— Imment",
  ].join("\n");
  const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#111;max-width:520px;margin:auto;padding:16px">
<h2 style="margin:0 0 12px">${esc(title)}</h2>
<p>Ciao ${esc(c.guestName)},</p><p>${esc(intro)}</p>
<table style="border-collapse:collapse;margin:12px 0"><tr><td style="padding:4px 12px 4px 0;color:#666">Evento</td><td>${esc(c.eventTitle)} con ${esc(c.hostName)}</td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#666">Quando</td><td>${esc(when)}</td></tr></table>
${links.map((l) => `<p><a href="${esc(l.url)}">${esc(l.label)}</a></p>`).join("")}
<p style="color:#666;font-size:12px">Imment</p></body></html>`;
  return { text, html };
}

const manage = (c: EmailCtx) => (c.manageUrl ? [{ label: "Annulla o riprogramma", url: c.manageUrl }] : []);

export function bookedEmail(c: EmailCtx): Mail {
  const subject = `Confermato: ${c.eventTitle} con ${c.hostName}`;
  return { to: c.to, subject, ...layout("Prenotazione confermata", "La tua prenotazione è confermata.", c, manage(c)) };
}

export function rescheduledEmail(c: EmailCtx): Mail {
  const subject = `Riprogrammato: ${c.eventTitle} con ${c.hostName}`;
  return { to: c.to, subject, ...layout("Appuntamento riprogrammato", "Il tuo appuntamento è stato spostato al nuovo orario.", c, manage(c)) };
}

export function reminderEmail(c: EmailCtx): Mail {
  const subject = `Promemoria: ${c.eventTitle} con ${c.hostName}`;
  return { to: c.to, subject, ...layout("Promemoria appuntamento", "Ti ricordiamo l'appuntamento nelle prossime 24 ore.", c, manage(c)) };
}

export function cancelledEmail(c: EmailCtx, byHost: boolean): Mail {
  const subject = `Annullato: ${c.eventTitle} con ${c.hostName}`;
  const intro = byHost ? `${c.hostName} ha annullato questo appuntamento.` : "Hai annullato questo appuntamento.";
  return { to: c.to, subject, ...layout("Appuntamento annullato", intro, { ...c, meetUrl: null }, []) };
}

/** Avviso all'host (a se stesso) di nuova prenotazione, annullamento o spostamento. */
export function hostNoticeEmail(
  kind: "booked" | "cancelled" | "rescheduled",
  c: EmailCtx & { guestEmail: string; answers?: string },
): Mail {
  const verb = { booked: "Nuova prenotazione", cancelled: "Prenotazione annullata", rescheduled: "Prenotazione spostata" }[kind];
  const when = formatWhen(c.start, c.end, c.timezone);
  const text = [`${verb}: ${c.eventTitle}`, `Con: ${c.guestName} <${c.guestEmail}>`, `Quando: ${when}`, ...(c.answers ? ["", c.answers] : [])].join("\n");
  const html = `<!doctype html><html><body style="font-family:Arial,sans-serif"><h3>${esc(verb)}: ${esc(c.eventTitle)}</h3>
<p>Con: ${esc(c.guestName)} &lt;${esc(c.guestEmail)}&gt;<br>Quando: ${esc(when)}</p>${c.answers ? `<pre style="font-family:inherit">${esc(c.answers)}</pre>` : ""}</body></html>`;
  return { to: c.to, subject: `${verb}: ${c.guestName} · ${c.eventTitle}`, text, html };
}
