"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createTeamAction } from "../team-actions";

export function CreateTeamForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const r = await createTeamAction(name);
      if (r.ok && r.id) return router.push(`/dashboard/teams/${r.id}`);
      setError(r.ok ? "Errore, riprova." : r.error);
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap items-start gap-2">
      <label className="min-w-56 flex-1 text-sm">
        <span className="sr-only">Nome del team</span>
        <input className="field !mt-0" placeholder="Es. Imment" value={name} onChange={(e) => setName(e.target.value)} />
        {error && <span role="alert" className="mt-1 block text-xs text-imm-magenta-dark">{error}</span>}
      </label>
      <button disabled={pending} className="btn-primary">{pending ? "Creo…" : "Crea il team"}</button>
    </form>
  );
}
