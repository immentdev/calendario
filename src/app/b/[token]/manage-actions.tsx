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
    <div className="mt-6 border-t border-imm-neutral-mid pt-4">
      <div className="flex flex-wrap items-center justify-center gap-3 text-sm">
        {canReschedule && (
          <Link href={`/b/${token}/reschedule`} className="btn-secondary">
            Riprogramma
          </Link>
        )}
        {!confirming ? (
          <button type="button" onClick={() => setConfirming(true)} className="btn-secondary">
            Annulla
          </button>
        ) : (
          <span className="flex items-center gap-2">
            Annullare davvero?
            <button type="button" disabled={busy} onClick={cancel} className="btn-danger">
              {busy ? "Annullo…" : "Sì, annulla"}
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="link">No</button>
          </span>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-imm-magenta-dark">{error}</p>}
    </div>
  );
}
