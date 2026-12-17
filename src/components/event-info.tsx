const initials = (n: string) => n.split(" ").map((w) => w[0]).slice(0, 2).join("").toUpperCase();

const Svg = ({ d }: { d: string }) => (
  <svg aria-hidden viewBox="0 0 24 24" className="size-5 shrink-0 fill-none stroke-current stroke-2" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
);

/** Colonna sinistra della pagina di prenotazione (stile Calendly): chi, titolo, durata, luogo, descrizione. */
export function EventInfo(p: {
  who: string;
  title: string;
  durationMin: number;
  group: boolean;
  description?: string | null;
  note?: string;
  /** Persone del team (avatar a iniziali). */
  people?: string[];
}) {
  return (
    <>
      {p.people && p.people.length > 0 && (
        <div className="mb-3 flex -space-x-2" aria-hidden>
          {p.people.slice(0, 4).map((n) => (
            <span key={n} className="grid size-9 place-items-center rounded-full border-2 border-white bg-imm-blue/10 text-xs font-bold text-imm-blue">{initials(n)}</span>
          ))}
        </div>
      )}
      <p className="text-sm font-semibold text-imm-blue-mid">{p.who}</p>
      <h1 className="mt-1 text-2xl font-bold">{p.title}</h1>
      <ul className="mt-4 space-y-2 text-sm font-semibold text-imm-blue-mid">
        <li className="flex items-center gap-2"><Svg d="M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z" />{p.durationMin} min</li>
        <li className="flex items-center gap-2">
          <Svg d={p.group ? "M17 20v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2M10 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM21 20v-2a4 4 0 0 0-3-3.9" : "M15 10l5-3v10l-5-3M4 6h11a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z"} />
          {p.group ? "Evento di gruppo" : "Google Meet"}
        </li>
      </ul>
      {p.note && <p className="mt-3 text-sm text-imm-blue-mid">{p.note}</p>}
      {p.description && <p className="mt-4 whitespace-pre-line text-sm">{p.description}</p>}
    </>
  );
}
