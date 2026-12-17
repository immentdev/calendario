import type { CustomField } from "@/db/schema";

/** Eventi standard Imment: punto di partenza che ogni host può modificare. */
export type EventTemplate = {
  slug: string;
  title: string;
  description: string | null;
  kind: "one_to_one" | "group";
  capacity: number;
  durationMin: number;
  bufferBeforeMin: number;
  bufferAfterMin: number;
  minNoticeMin: number;
  customFields: CustomField[];
};

export const STANDARD_EVENTS: EventTemplate[] = [
  {
    slug: "discovery",
    title: "Discovery call",
    description: "Prima chiamata conoscitiva.",
    kind: "one_to_one",
    capacity: 1,
    durationMin: 30,
    bufferBeforeMin: 0,
    bufferAfterMin: 10,
    minNoticeMin: 240,
    customFields: [
      { key: "startup", label: "Nome della startup", type: "text", required: true },
      { key: "sito", label: "Sito web", type: "text", required: false },
      { key: "bisogno", label: "Di cosa hai bisogno?", type: "textarea", required: true },
    ],
  },
  {
    slug: "investor-readiness",
    title: "Sessione di Investor Readiness",
    description: "Valutazione del livello IRL e prossimi passi.",
    kind: "one_to_one",
    capacity: 1,
    durationMin: 60,
    bufferBeforeMin: 10,
    bufferAfterMin: 10,
    minNoticeMin: 240,
    customFields: [
      { key: "startup", label: "Nome della startup", type: "text", required: true },
      { key: "stadio", label: "Stadio attuale", type: "select", required: true, options: ["Idea", "MVP", "Primi ricavi", "Crescita"] },
      { key: "irl", label: "IRL stimato (1-9)", type: "text", required: false },
      { key: "deck", label: "Hai già un investor deck?", type: "checkbox", required: false },
    ],
  },
  {
    slug: "webinar",
    title: "Webinar Imment",
    description: null,
    kind: "group",
    capacity: 50,
    durationMin: 60,
    bufferBeforeMin: 0,
    bufferAfterMin: 0,
    minNoticeMin: 24 * 60,
    customFields: [],
  },
];
