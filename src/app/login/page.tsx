import { redirect } from "next/navigation";
import { connection } from "next/server";
import { auth, signIn } from "@/auth";

// Pagina legata alla sessione: si genera a ogni richiesta (vedi docs: authentication-with-cache-components).
export const instant = false;

export const metadata = { title: "Accedi" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  await connection();
  if ((await auth())?.user) redirect("/dashboard");
  const { error } = await searchParams;

  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-4 py-12">
      <div>
        <h1 className="heading text-2xl">Accedi a Imment Calendario</h1>
        <p className="mt-2 text-sm text-imm-blue-mid">
          Gestisci disponibilità e appuntamenti con il tuo account Google Workspace Imment.
        </p>
      </div>
      {error && (
        <p role="alert" className="rounded border border-imm-magenta-dark bg-imm-magenta-light/15 p-3 text-sm text-imm-magenta-dark">
          Accesso negato. Usa un account del dominio Imment.
        </p>
      )}
      <form
        action={async () => {
          "use server";
          await signIn("google", { redirectTo: "/dashboard" });
        }}
      >
        <button className="btn-primary w-full">Accedi con Google</button>
      </form>
    </main>
  );
}
