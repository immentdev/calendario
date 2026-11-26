import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getBookingByToken } from "@/lib/booking";

export const instant = false;
export const metadata = { title: "Prenotazione · Imment Calendario", robots: { index: false } };

export default async function ConfirmationPage({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const b = await getBookingByToken(token);
  if (!b) notFound();

  const when = new Intl.DateTimeFormat("it-IT", {
    timeZone: b.hostTimezone, weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(b.startsAt);
  const cancelled = b.bookingStatus === "cancelled" || b.attendeeStatus === "cancelled";

  return (
    <main className="mx-auto max-w-md px-4 py-12">
      <div className="rounded-lg border border-neutral-200 bg-white p-6 shadow-sm">
        <h1 className="text-xl font-semibold">{cancelled ? "Prenotazione annullata" : "Prenotazione confermata"}</h1>
        <dl className="mt-4 space-y-2 text-sm">
          <div><dt className="text-neutral-500">Evento</dt><dd>{b.eventTitle} con {b.hostName}</dd></div>
          <div><dt className="text-neutral-500">Quando</dt><dd className="capitalize">{when} ({b.hostTimezone})</dd></div>
          {b.meetUrl && !cancelled && (
            <div><dt className="text-neutral-500">Videochiamata</dt><dd><a className="underline" href={b.meetUrl}>{b.meetUrl}</a></dd></div>
          )}
        </dl>
        {!cancelled && b.meetUrl && <p className="mt-4 text-sm text-neutral-600">Riceverai l&apos;invito sul calendario all&apos;indirizzo {b.attendeeEmail}.</p>}
      </div>
    </main>
  );
}
