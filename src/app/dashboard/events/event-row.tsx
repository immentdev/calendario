"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { setEventActiveAction } from "../setup-actions";

export function EventRow(p: { id: string; title: string; meta: string; path: string; active: boolean; team?: string | null }) {
  const [active, setActive] = useState(p.active);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();

  function toggle() {
    const next = !active;
    setActive(next);
    start(async () => {
      const r = await setEventActiveAction(p.id, next);
      if (!r.ok) setActive(!next);
    });
  }

  async function copy() {
    await navigator.clipboard.writeText(`${location.origin}${p.path}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <li className={`card flex overflow-hidden border-t-4 !border-t-imm-blue ${active ? "" : "!border-t-imm-blue-mid/40 opacity-70"}`}>
      <div className="flex flex-1 flex-col gap-3 p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-bold">{p.title}</h2>
            <p className="text-sm text-imm-blue-mid">{p.meta}</p>
            {p.team && <p className="text-xs text-imm-blue-mid">Team {p.team}</p>}
          </div>
          <button type="button" role="switch" aria-checked={active} aria-label={active ? "Disattiva evento" : "Attiva evento"} disabled={pending} onClick={toggle}
            className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${active ? "bg-imm-blue" : "bg-imm-blue-mid/40"}`}>
            <span className={`absolute top-0.5 size-5 rounded-full bg-white transition-all ${active ? "left-[1.375rem]" : "left-0.5"}`} />
          </button>
        </div>
        <a className="link text-sm" href={p.path}>{p.path}</a>
        <div className="mt-auto flex gap-2 border-t border-imm-neutral-mid pt-3">
          <button type="button" onClick={copy} className="btn-secondary !py-1.5">{copied ? "Copiato ✓" : "Copia link"}</button>
          <Link href={`/dashboard/events/${p.id}`} className="btn-secondary !py-1.5">Modifica</Link>
        </div>
      </div>
    </li>
  );
}
