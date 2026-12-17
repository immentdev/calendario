import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getBookingByToken } from "@/lib/booking";
import { formatWhen } from "@/lib/emails";
import { ManageActions } from "./manage-actions";

export const instant = false;
export const metadata = { title: "Prenotazione · Imment Calendario", robots: { index: false } };

export default async function ConfirmationPage({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const b = await getBookingByToken(token);
  if (!b) notFound();

  const tz = b.attendeeTimezone ?? b.hostTimezone;
  const cancelled = b.bookingStatus === "cancelled" || b.attendeeStatus === "cancelled";
  const past = b.startsAt <= new Date();
  const active = !cancelled && !past;

  const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const when = `${stamp(b.startsAt)}/${stamp(b.endsAt)}`;
  const google = `https://calendar.google.com/calendar/render?${new URLSearchParams({ action: "TEMPLATE", text: `${b.eventTitle} con ${b.hostName}`, dates: when, details: b.meetUrl ?? "" })}`;
  const ics = `data:text/calendar;charset=utf-8,${encodeURIComponent(["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Calendario//IT", "BEGIN:VEVENT", `UID:${token}@calendario`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(b.startsAt)}`, `DTEND:${stamp(b.endsAt)}`, `SUMMARY:${b.eventTitle} con ${b.hostName}`, ...(b.meetUrl ? [`URL:${b.meetUrl}`] : []), "END:VEVENT", "END:VCALENDAR"].join("\r\n"))}`;

  return (
    <main className="cal-page mx-auto w-full max-w-xl px-4 py-10 sm:py-16">
      <div className="card p-6 sm:p-10">
        <div className="text-center">
          <span aria-hidden className={`mx-auto grid size-12 place-items-center rounded-full text-2xl text-white ${cancelled ? "bg-imm-magenta-dark" : "bg-imm-teal-dark"}`}>{cancelled ? "✕" : "✓"}</span>
          <h1 className="mt-4 text-2xl font-bold">
            {cancelled ? "Prenotazione annullata" : past ? "Appuntamento concluso" : "Sei in programma"}
          </h1>
          {active && <p className="mt-1 text-sm text-imm-blue-mid">Abbiamo inviato una email di conferma a {b.attendeeEmail}.</p>}
        </div>
        <dl className="mt-6 space-y-3 rounded-lg border border-imm-neutral-mid p-5 text-sm">
          <div><dt className="font-bold">{b.eventTitle}</dt><dd className="text-imm-blue-mid">con {b.hostName}</dd></div>
          <div><dt className="sr-only">Quando</dt><dd className="font-semibold first-letter:uppercase">{formatWhen(b.startsAt, b.endsAt, tz)}</dd></div>
          {b.meetUrl && active && (
            <div><dt className="sr-only">Videochiamata</dt><dd><a className="link" href={b.meetUrl}>{b.meetUrl}</a></dd></div>
          )}
        </dl>
        {active && (
          <p className="mt-4 flex flex-wrap justify-center gap-3 text-sm">
            <a className="btn-secondary" href={google} target="_blank" rel="noreferrer">Aggiungi a Google Calendar</a>
            <a className="btn-secondary" href={ics} download="appuntamento.ics">Scarica .ics</a>
          </p>
        )}
        {active && <ManageActions token={token} canReschedule={b.eventKind === "one_to_one"} />}
      </div>
    </main>
  );
}
