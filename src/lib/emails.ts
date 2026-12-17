import { appUrl } from "./google";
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

const C = { dark: "#0E2D54", mid: "#234980", blue: "#5195FF", neutral: "#F3F6F9", line: "#E8ECF3", yellow: "#FADE29" };

function layout(title: string, intro: string, c: EmailCtx, extra: { label: string; url: string }[]): { text: string; html: string } {
  const when = formatWhen(c.start, c.end, c.timezone);
  const meet = c.meetUrl ? { label: "Entra nella videochiamata", url: c.meetUrl } : null;
  const text = [
    `Ciao ${c.guestName},`, "", intro, "",
    `Evento: ${c.eventTitle} con ${c.hostName}`,
    `Quando: ${when}`,
    ...(meet ? [`Videochiamata Google Meet: ${meet.url}`] : []),
    ...extra.map((l) => `${l.label}: ${l.url}`),
    "", "Il team Imment",
  ].join("\n");
  const row = (k: string, v: string) =>
    `<tr><td style="padding:6px 16px 6px 0;color:${C.mid};vertical-align:top">${k}</td><td style="padding:6px 0;color:${C.dark}">${v}</td></tr>`;
  // Il giallo (Capital Yellow) è riservato alla CTA principale: qui l'accesso alla call.
  const button = meet
    ? `<p style="margin:20px 0 8px"><a href="${esc(meet.url)}" style="display:inline-block;background:${C.yellow};color:${C.dark};font-weight:600;text-decoration:none;padding:12px 22px;border-radius:4px">${esc(meet.label)}</a></p>`
    : "";
  const links = extra.map((l) => `<p style="margin:6px 0"><a href="${esc(l.url)}" style="color:${C.mid}">${esc(l.label)}</a></p>`).join("");
  const html = `<!doctype html><html lang="it"><body style="margin:0;background:${C.neutral};font-family:'Inter Tight',Inter,'Helvetica Neue',Arial,sans-serif;color:${C.dark}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.neutral};padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border:1px solid ${C.line};border-radius:8px">
<tr><td style="padding:20px 24px;border-bottom:1px solid ${C.line}"><img src="${appUrl()}/brand/logo.png" alt="Imment" height="28" style="height:28px;width:auto;display:block"></td></tr>
<tr><td style="padding:24px">
<h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:${C.dark}">${esc(title)}</h1>
<p style="margin:0 0 4px">Ciao ${esc(c.guestName)},</p><p style="margin:0 0 16px">${esc(intro)}</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:15px">${row("Evento", `${esc(c.eventTitle)} con ${esc(c.hostName)}`)}${row("Quando", esc(when))}</table>
${button}${links}
<p style="margin:24px 0 0;color:${C.mid}">Il team Imment</p>
</td></tr></table>
<p style="font-size:12px;color:${C.mid};margin:12px 0 0">Startup Capital Engine · IMMENT S.r.l.</p>
</td></tr></table></body></html>`;
  return { text, html };
}

const manage = (c: EmailCtx) => (c.manageUrl ? [{ label: "Annulla o riprogramma l'appuntamento", url: c.manageUrl }] : []);

export function bookedEmail(c: EmailCtx): Mail {
  const subject = `Confermato: ${c.eventTitle} con ${c.hostName}`;
  return { to: c.to, subject, ...layout("Prenotazione confermata", "La tua prenotazione è confermata. Qui trovi i dettagli.", c, manage(c)) };
}

export function rescheduledEmail(c: EmailCtx): Mail {
  const subject = `Riprogrammato: ${c.eventTitle} con ${c.hostName}`;
  return { to: c.to, subject, ...layout("Appuntamento riprogrammato", "Abbiamo spostato il tuo appuntamento al nuovo orario.", c, manage(c)) };
}

export function reminderEmail(c: EmailCtx): Mail {
  const subject = `Promemoria: ${c.eventTitle} con ${c.hostName}`;
  return { to: c.to, subject, ...layout("Promemoria appuntamento", "Ti ricordiamo che l'appuntamento è nelle prossime 24 ore.", c, manage(c)) };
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
