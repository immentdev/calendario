"use client";

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-4 py-16">
      <h1 className="heading text-2xl">Qualcosa non ha funzionato</h1>
      <p className="text-sm text-imm-blue-mid">
        Abbiamo avuto un problema nel caricare questa pagina. Riprova: se si ripete, scrivi al team Imment.
      </p>
      <div>
        <button type="button" onClick={reset} className="btn-primary">Riprova</button>
      </div>
    </main>
  );
}
