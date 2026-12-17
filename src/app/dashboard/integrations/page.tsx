import { redirect } from "next/navigation";
import { connection } from "next/server";
import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db, schema } from "@/db";

export const instant = false;
export const metadata = { title: "Integrazioni" };

const FLASH: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "Google Calendar collegato." },
  denied: { ok: false, text: "Collegamento annullato: non hai concesso l'accesso al calendario." },
  state: { ok: false, text: "Collegamento non riuscito (sessione scaduta). Riprova." },
  error: { ok: false, text: "Collegamento non riuscito. Riprova tra poco." },
};

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<{ google?: string }> }) {
  await connection();
  const session = await auth();
  if (!session?.user) redirect("/login");
  const { google } = await searchParams;
  const flash = google ? FLASH[google] : undefined;
  const connected = await db.query.calendarConnections.findFirst({ where: eq(schema.calendarConnections.userId, session.user.id) });

  return (
    <main className="w-full max-w-3xl px-4 py-8">
      <h1 className="heading text-2xl">Integrazioni</h1>
      {flash && (
        <p role="status" className={`mt-6 rounded border p-3 text-sm ${flash.ok ? "border-imm-teal-dark bg-imm-teal-light/30" : "border-imm-magenta-dark bg-imm-magenta-light/15 text-imm-magenta-dark"}`}>
          {flash.text}
        </p>
      )}
      <section className="card mt-6 p-5">
        <h2 className="font-bold">Google Calendar</h2>
        {connected ? (
          <p className="mt-2 text-sm">
            Collegato. Gli impegni sul tuo calendario bloccano gli slot e le prenotazioni creano l&apos;evento con Meet.{" "}
            {!connected.scope?.includes("gmail.send") && (
              <strong className="text-imm-magenta-dark">Manca il permesso per inviare le email: ricollega per attivarlo. </strong>
            )}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- redirect OAuth verso Google: serve navigazione piena */}
            <a className="link" href="/api/google/connect">Ricollega</a>
          </p>
        ) : (
          <>
            <p className="mt-2 text-sm">Non collegato: le prenotazioni vengono registrate ma non compaiono sul tuo calendario e non c&apos;è il link Meet.</p>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- redirect OAuth verso Google: serve navigazione piena */}
            <a href="/api/google/connect" className="btn-primary mt-3">Collega Google Calendar</a>
          </>
        )}
      </section>
    </main>
  );
}
