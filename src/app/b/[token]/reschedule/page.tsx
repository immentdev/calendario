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

  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-8">
      <div className="card p-5 sm:p-8">
        <p className="text-sm text-imm-blue-mid">{b.hostName}</p>
        <h1 className="heading mt-1 text-2xl">Riprogramma: {b.eventTitle}</h1>
        {active && b.eventKind === "one_to_one" ? (
          <>
            <p className="mt-1 text-sm text-imm-blue-mid">Orario attuale: {formatWhen(b.startsAt, b.endsAt, tz)}</p>
            <BookingClient hostSlug={b.publicSlug} eventSlug={b.eventSlug} hostTimezone={b.hostTimezone} group={false} fields={[]} pick={b.pick} mode={b.eventMode} reschedule={{ token }} />
          </>
        ) : (
          <p className="mt-4 text-sm text-imm-blue-dark">Questo appuntamento non può essere riprogrammato.</p>
        )}
        <Link href={`/b/${token}`} className="mt-6 inline-block text-sm underline">← Torna alla prenotazione</Link>
      </div>
    </main>
  );
}
