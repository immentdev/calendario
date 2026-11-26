import { connection } from "next/server";
import { redirect } from "next/navigation";
import { auth, signOut } from "@/auth";

// Pagina legata alla sessione: si genera a ogni richiesta (vedi docs: authentication-with-cache-components).
export const instant = false;

export const metadata = { title: "Dashboard · Imment Calendario" };

export default async function DashboardPage() {
  await connection();
  const session = await auth();
  if (!session?.user) redirect("/login");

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
      <p className="mt-6 text-sm text-neutral-600">
        La tua pagina pubblica sarà <code>/{session.user.slug}</code>. Tipi di evento e
        disponibilità arrivano nella fase 2.
      </p>
    </main>
  );
}
