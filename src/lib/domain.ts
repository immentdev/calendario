/** Solo gli account del Workspace Imment possono entrare (ALLOWED_DOMAIN, default imment.it). */
export function isAllowedEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const domain = (process.env.ALLOWED_DOMAIN ?? "imment.it").toLowerCase();
  return email.toLowerCase().endsWith(`@${domain}`);
}

/** Email degli admin, separate da virgola (ADMIN_EMAILS). Il primo accesso le promuove ad admin. */
export function isAdminEmail(email: string): boolean {
  return (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(email.toLowerCase());
}
