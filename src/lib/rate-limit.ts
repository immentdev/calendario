// ponytail: contatori in memoria, uno per istanza serverless: frena script e abusi semplici, non un attacco distribuito.
// Se serve un tetto globale: tabella su Postgres o Upstash/Redis.
const hits = new Map<string, number[]>();

/** true se la richiesta è consentita: al massimo `max` richieste per `key` negli ultimi `windowMs`. */
export function allow(key: string, max: number, windowMs: number, now = Date.now()): boolean {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v[v.length - 1] >= windowMs) hits.delete(k);
  return true;
}

/** IP del client: Netlify lo mette in x-nf-client-connection-ip, altrimenti il primo di x-forwarded-for. */
export function clientIp(request: Request): string {
  const h = request.headers;
  return h.get("x-nf-client-connection-ip") ?? h.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown";
}

/** Risposta 429 se `ip` ha superato il limite per `bucket`, altrimenti null. */
export function limited(request: Request, bucket: string, max: number, windowMs: number): Response | null {
  if (allow(`${bucket}:${clientIp(request)}`, max, windowMs)) return null;
  return Response.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(Math.ceil(windowMs / 1000)) } });
}

// ---- cache breve per richieste identiche ----
const cache = new Map<string, { at: number; value: Promise<unknown> }>();

export const clearMemo = () => cache.clear();

/** Stessa chiave entro `ttlMs` = stessa promessa: richieste concorrenti identiche calcolano una volta sola. Gli errori non restano in cache. */
export function memo<T>(key: string, ttlMs: number, fn: () => Promise<T>, now = Date.now()): Promise<T> {
  const hit = cache.get(key);
  if (hit && now - hit.at < ttlMs) return hit.value as Promise<T>;
  const value = fn();
  cache.set(key, { at: now, value });
  value.catch(() => cache.get(key)?.value === value && cache.delete(key));
  if (cache.size > 500) for (const [k, v] of cache) if (now - v.at >= ttlMs) cache.delete(k);
  return value;
}
