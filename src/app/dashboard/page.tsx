import { redirect } from "next/navigation";
import { connection } from "next/server";
import { eq } from "drizzle-orm";
import { auth, signOut } from "@/auth";
import { db, schema } from "@/db";

// Pagina legata alla sessione: si genera a ogni richiesta (vedi docs: authentication-with-cache-components).
export const instant = false;

export const metadata = { title: "Dashboard · Imment Calendario" };

const FLASH: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "Google Calendar collegato." },
  denied: { ok: false, text: "Collegamento annullato: non hai concesso l'accesso al calendario." },
  state: { ok: false, text: "Collegamento non riuscito (sessione scaduta). Riprova." },
  error: { ok: false, text: "Collegamento non riuscito. Riprova tra poco." },
};

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ google?: string }> }) {
  await connection();
  const session = await auth();
  if (!session?.user) redirect("/login");
  const { google } = await searchParams;
  const flash = google ? FLASH[google] : undefined;

  const [connected, events] = await Promise.all([
    db.query.calendarConnections.findFirst({ where: eq(schema.calendarConnections.userId, session.user.id) }),
    db.select().from(schema.eventTypes).where(eq(schema.eventTypes.ownerId, session.user.id)),
  ]);

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Ciao {session.user.name}</h1>
        <form
          action={async () => {
            "use server";
            await signOut({ redirectTo: "/login" });
          }}
        >
          <button className="text-sm underline">Esci</button>
        </form>
      </header>

      {flash && (
        <p role="status" className={`mt-6 rounded border p-3 text-sm ${flash.ok ? "border-green-300 bg-green-50 text-green-900" : "border-red-300 bg-red-50 text-red-900"}`}>
          {flash.text}
        </p>
      )}

      <section className="mt-8 rounded border border-neutral-200 p-4">
        <h2 className="font-medium">Google Calendar</h2>
        {connected ? (
          <p className="mt-2 text-sm text-neutral-700">
            Collegato. Gli impegni sul tuo calendario bloccano gli slot e le prenotazioni creano l&apos;evento con Meet.{" "}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- redirect OAuth verso Google: serve navigazione piena */}
            <a className="underline" href="/api/google/connect">Ricollega</a>
          </p>
        ) : (
          <>
            <p className="mt-2 text-sm text-neutral-700">
              Non collegato: le prenotazioni vengono registrate ma non compaiono sul tuo calendario e non c&apos;è il link Meet.
            </p>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- redirect OAuth verso Google: serve navigazione piena */}
            <a href="/api/google/connect" className="mt-3 inline-block rounded bg-black px-4 py-2 text-sm text-white">
              Collega Google Calendar
            </a>
          </>
        )}
      </section>

      <section className="mt-6 rounded border border-neutral-200 p-4">
        <h2 className="font-medium">Le tue pagine di prenotazione</h2>
        <ul className="mt-2 space-y-1 text-sm">
          {events.map((e) => (
            <li key={e.id}>
              <a className="underline" href={`/${session.user.slug}/${e.slug}`}>/{session.user.slug}/{e.slug}</a>
              <span className="text-neutral-500"> · {e.title}{e.active ? "" : " (disattivo)"}</span>
            </li>
          ))}
          {events.length === 0 && <li className="text-neutral-500">Nessun tipo di evento ancora.</li>}
        </ul>
      </section>
    </main>
  );
}
