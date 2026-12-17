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

  return (
    <main className="mx-auto w-full max-w-md px-4 py-10">
      <div className="card p-6">
        <h1 className="heading text-xl">
          {cancelled ? "Prenotazione annullata" : past ? "Appuntamento concluso" : "Prenotazione confermata"}
        </h1>
        <dl className="mt-4 space-y-2 text-sm">
          <div><dt className="text-imm-blue-mid">Evento</dt><dd>{b.eventTitle} con {b.hostName}</dd></div>
          <div><dt className="text-imm-blue-mid">Quando</dt><dd className="capitalize">{formatWhen(b.startsAt, b.endsAt, tz)}</dd></div>
          {b.meetUrl && active && (
            <div><dt className="text-imm-blue-mid">Videochiamata</dt><dd><a className="link" href={b.meetUrl}>{b.meetUrl}</a></dd></div>
          )}
        </dl>
        {active && b.meetUrl && <p className="mt-4 text-sm text-imm-blue-mid">Riceverai l&apos;invito sul calendario all&apos;indirizzo {b.attendeeEmail}.</p>}
        {active && <ManageActions token={token} canReschedule={b.eventKind === "one_to_one"} />}
      </div>
    </main>
  );
}
