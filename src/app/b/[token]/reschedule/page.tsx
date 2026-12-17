import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getBookingByToken } from "@/lib/booking";
import { formatWhen } from "@/lib/emails";
import { BookingClient } from "@/app/[host]/[event]/booking-client";

export const instant = false;
export const metadata = { title: "Riprogramma · Imment Calendario", robots: { index: false } };

export default async function ReschedulePage({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const b = await getBookingByToken(token);
  if (!b) notFound();

  const active = b.bookingStatus === "confirmed" && b.attendeeStatus === "confirmed" && b.startsAt > new Date();
  const tz = b.attendeeTimezone ?? b.hostTimezone;

  const info = (
    <>
      <p className="text-sm font-semibold text-imm-blue-mid">{b.hostName}</p>
      <h1 className="mt-1 text-2xl font-bold">Riprogramma: {b.eventTitle}</h1>
      {active && <p className="mt-3 text-sm text-imm-blue-mid">Orario attuale: <span className="capitalize">{formatWhen(b.startsAt, b.endsAt, tz)}</span></p>}
      <Link href={`/b/${token}`} className="link mt-6 inline-block text-sm">← Torna alla prenotazione</Link>
    </>
  );

  if (active && b.eventKind === "one_to_one") {
    return <BookingClient hostSlug={b.publicSlug} eventSlug={b.eventSlug} hostTimezone={b.hostTimezone} group={false} fields={[]} pick={b.pick} mode={b.eventMode} reschedule={{ token }} info={info} />;
  }
  return (
    <main className="cal-page mx-auto w-full max-w-md px-4 py-10">
      <div className="card p-6">
        {info}
        <p className="mt-4 text-sm">Questo appuntamento non può essere riprogrammato.</p>
      </div>
    </main>
  );
}
