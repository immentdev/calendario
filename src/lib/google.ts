import type { Interval } from "./availability/engine";

type FetchLike = typeof fetch;

/** Scambia il refresh token con un access token di breve durata. */
export async function getAccessToken(
  refreshToken: string,
  fetchImpl: FetchLike = fetch,
): Promise<string> {
  const res = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.AUTH_GOOGLE_ID ?? "",
      client_secret: process.env.AUTH_GOOGLE_SECRET ?? "",
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) throw new Error(`Google token refresh fallito (${res.status})`);
  const json = (await res.json()) as { access_token?: string };
  if (!json.access_token) throw new Error("Google non ha restituito un access token");
  return json.access_token;
}

/**
 * Intervalli occupati del calendario (eventi "occupato"; quelli "libero" sono ignorati da Google).
 * Se Google risponde con errore LANCIA: meglio non offrire slot che offrirne di sovrapposti.
 */
export async function fetchBusy(
  args: { refreshToken: string; calendarId: string; timeMin: Date; timeMax: Date },
  fetchImpl: FetchLike = fetch,
): Promise<Interval[]> {
  const token = await getAccessToken(args.refreshToken, fetchImpl);
  const res = await fetchImpl("https://www.googleapis.com/calendar/v3/freeBusy", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      timeMin: args.timeMin.toISOString(),
      timeMax: args.timeMax.toISOString(),
      items: [{ id: args.calendarId }],
    }),
  });
  if (!res.ok) throw new Error(`Google freeBusy fallito (${res.status})`);
  const json = (await res.json()) as {
    calendars?: Record<string, { busy?: { start: string; end: string }[]; errors?: unknown[] }>;
  };
  const cal = json.calendars?.[args.calendarId];
  if (!cal || cal.errors?.length) throw new Error("Google freeBusy: calendario non leggibile");
  return (cal.busy ?? []).map((b) => ({ start: new Date(b.start), end: new Date(b.end) }));
}

// ---------- Collegamento calendario (OAuth, ambiti Calendar) ----------

export const CALENDAR_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.freebusy",
  // Email di conferma/promemoria inviate dalla casella dell'host.
  "https://www.googleapis.com/auth/gmail.send",
];

export function appUrl(): string {
  return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

export const calendarRedirectUri = () => `${appUrl()}/api/google/callback`;

export function buildConnectUrl(state: string, loginHint?: string): string {
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.search = new URLSearchParams({
    client_id: process.env.AUTH_GOOGLE_ID ?? "",
    redirect_uri: calendarRedirectUri(),
    response_type: "code",
    scope: CALENDAR_SCOPES.join(" "),
    access_type: "offline", // serve per ottenere il refresh token
    prompt: "consent", // forza il refresh token anche se l'utente ha già dato consenso
    include_granted_scopes: "true",
    state,
    ...(loginHint ? { login_hint: loginHint } : {}),
  }).toString();
  return u.toString();
}

export async function exchangeCode(
  code: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ refreshToken: string; scope: string }> {
  const res = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.AUTH_GOOGLE_ID ?? "",
      client_secret: process.env.AUTH_GOOGLE_SECRET ?? "",
      redirect_uri: calendarRedirectUri(),
      grant_type: "authorization_code",
    }),
  });
  if (!res.ok) throw new Error(`Scambio del codice Google fallito (${res.status})`);
  const json = (await res.json()) as { refresh_token?: string; scope?: string };
  if (!json.refresh_token) throw new Error("Google non ha restituito un refresh token");
  return { refreshToken: json.refresh_token, scope: json.scope ?? "" };
}

// ---------- Eventi con Google Meet ----------

export type GuestInput = { email: string; name: string };

export type CreatedEvent = { eventId: string; meetUrl: string | null };

type EventArgs = { refreshToken: string; calendarId: string };

/** Crea l'evento con link Meet. Google invia l'invito agli ospiti (sendUpdates=all). */
export async function createCalendarEvent(
  args: EventArgs & {
    title: string;
    description?: string | null;
    start: Date;
    end: Date;
    timezone: string;
    guests: GuestInput[];
    requestId: string;
  },
  fetchImpl: FetchLike = fetch,
): Promise<CreatedEvent> {
  const token = await getAccessToken(args.refreshToken, fetchImpl);
  const url = new URL(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(args.calendarId)}/events`,
  );
  url.searchParams.set("conferenceDataVersion", "1");
  url.searchParams.set("sendUpdates", "all");
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      summary: args.title,
      description: args.description ?? undefined,
      start: { dateTime: args.start.toISOString(), timeZone: args.timezone },
      end: { dateTime: args.end.toISOString(), timeZone: args.timezone },
      attendees: args.guests.map((g) => ({ email: g.email, displayName: g.name })),
      // Nei webinar gli iscritti non devono vedere gli indirizzi degli altri.
      guestsCanSeeOtherGuests: false,
      guestsCanInviteOthers: false,
      conferenceData: {
        createRequest: {
          requestId: args.requestId,
          conferenceSolutionKey: { type: "hangoutsMeet" },
        },
      },
    }),
  });
  if (!res.ok) throw new Error(`Google: creazione evento fallita (${res.status})`);
  const json = (await res.json()) as {
    id?: string;
    hangoutLink?: string;
    conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
  };
  if (!json.id) throw new Error("Google non ha restituito l'id dell'evento");
  const meetUrl =
    json.hangoutLink ??
    json.conferenceData?.entryPoints?.find((e) => e.entryPointType === "video")?.uri ??
    null;
  return { eventId: json.id, meetUrl };
}

/** Sostituisce la lista ospiti di un evento esistente (webinar: nuovo iscritto). */
export async function setEventGuests(
  args: EventArgs & { eventId: string; guests: GuestInput[] },
  fetchImpl: FetchLike = fetch,
): Promise<void> {
  const token = await getAccessToken(args.refreshToken, fetchImpl);
  const url = new URL(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(args.calendarId)}/events/${encodeURIComponent(args.eventId)}`,
  );
  url.searchParams.set("sendUpdates", "all");
  const res = await fetchImpl(url, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      attendees: args.guests.map((g) => ({ email: g.email, displayName: g.name })),
    }),
  });
  if (!res.ok) throw new Error(`Google: aggiornamento ospiti fallito (${res.status})`);
}

export async function deleteCalendarEvent(
  args: EventArgs & { eventId: string },
  fetchImpl: FetchLike = fetch,
): Promise<void> {
  const token = await getAccessToken(args.refreshToken, fetchImpl);
  const url = new URL(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(args.calendarId)}/events/${encodeURIComponent(args.eventId)}`,
  );
  url.searchParams.set("sendUpdates", "all");
  const res = await fetchImpl(url, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
  // 410 = già cancellato: va bene.
  if (!res.ok && res.status !== 410) throw new Error(`Google: cancellazione evento fallita (${res.status})`);
}
