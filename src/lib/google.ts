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
