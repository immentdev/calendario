"use client";

import { useState, useTransition } from "react";
import { cancelBookingAction } from "./actions";

export function CancelBookingButton({ bookingId, attendees }: { bookingId: string; attendees: number }) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!confirming) {
    return <button type="button" onClick={() => setConfirming(true)} className="text-sm underline">Annulla</button>;
  }
  return (
    <span className="flex flex-wrap items-center gap-2 text-sm">
      Annullare{attendees > 1 ? ` (${attendees} iscritti avvisati)` : ""}?
      <button
        type="button" disabled={pending}
        onClick={() => start(async () => { const r = await cancelBookingAction(bookingId); if (!r.ok) setError(r.error ?? "Errore"); })}
        className="btn-danger !px-2 !py-1"
      >
        {pending ? "…" : "Sì"}
      </button>
      <button type="button" onClick={() => setConfirming(false)} className="link">No</button>
      {error && <span role="alert" className="text-imm-magenta-dark">{error}</span>}
    </span>
  );
}
