/** "Mario Rossi" -> "mario-rossi" */
export function slugify(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "utente";
}

/** Parole che collidono con le rotte dell'app: non possono essere lo slug di un utente. */
export const RESERVED_SLUGS = new Set([
  "api", "dashboard", "login", "logout", "b", "booking", "admin", "_next", "static", "public",
]);
