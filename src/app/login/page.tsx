import { connection } from "next/server";
import { redirect } from "next/navigation";
import { auth, signIn } from "@/auth";

// Pagina legata alla sessione: si genera a ogni richiesta (vedi docs: authentication-with-cache-components).
export const instant = false;

export const metadata = { title: "Accedi · Imment Calendario" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  await connection();
  if ((await auth())?.user) redirect("/dashboard");
  const { error } = await searchParams;

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 px-4">
      <h1 className="text-2xl font-semibold">Imment Calendario</h1>
      <p className="text-sm text-neutral-600">
        Accesso riservato al team Imment. Usa il tuo account Google Workspace.
      </p>
      {error && (
        <p role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          Accesso negato. Serve un account del dominio Imment.
        </p>
      )}
      <form
        action={async () => {
          "use server";
          await signIn("google", { redirectTo: "/dashboard" });
        }}
      >
        <button className="w-full rounded bg-black px-4 py-2 text-white">
          Accedi con Google
        </button>
      </form>
    </main>
  );
}
