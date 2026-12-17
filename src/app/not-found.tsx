import Link from "next/link";

export const metadata = { title: "Pagina non trovata" };

export default function NotFound() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-4 py-16">
      <h1 className="heading text-2xl">Non troviamo questa pagina</h1>
      <p className="text-sm text-imm-blue-mid">
        Il link potrebbe essere sbagliato o l&apos;evento non essere più disponibile. Controlla l&apos;indirizzo o chiedi a chi te lo ha inviato un nuovo link.
      </p>
      <Link href="/" className="link text-sm">Torna all&apos;inizio</Link>
    </main>
  );
}
