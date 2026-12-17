"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createStandardEventsAction } from "../setup-actions";

export function StandardEventsButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button
        type="button" disabled={pending} className="btn-primary"
        onClick={() => start(async () => {
          const r = await createStandardEventsAction();
          if (r.ok) router.refresh(); else setError(r.ok === false ? r.error ?? "Errore" : "Errore");
        })}
      >
        {pending ? "Creo gli eventi…" : "Crea gli eventi standard"}
      </button>
      {error && <p role="alert" className="mt-2 text-sm text-imm-magenta-dark">{error}</p>}
    </>
  );
}
