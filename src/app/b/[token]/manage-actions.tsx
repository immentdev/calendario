"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function ManageActions({ token, canReschedule }: { token: string; canReschedule: boolean }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function cancel() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/bookings/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      if (res.ok || res.status === 409) return router.refresh();
      setError("Non è stato possibile annullare. Riprova.");
    } catch {
      setError("Connessione assente. Riprova.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-6 border-t border-neutral-200 pt-4">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {canReschedule && (
          <Link href={`/b/${token}/reschedule`} className="rounded border border-neutral-300 px-3 py-2 hover:border-black">
            Riprogramma
          </Link>
        )}
        {!confirming ? (
          <button type="button" onClick={() => setConfirming(true)} className="rounded border border-neutral-300 px-3 py-2 hover:border-black">
            Annulla
          </button>
        ) : (
          <span className="flex items-center gap-2">
            Annullare davvero?
            <button type="button" disabled={busy} onClick={cancel} className="rounded bg-red-700 px-3 py-2 text-white disabled:opacity-50">
              {busy ? "Annullo…" : "Sì, annulla"}
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="underline">No</button>
          </span>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </div>
  );
}
