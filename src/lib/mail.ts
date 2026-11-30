import { getAccessToken } from "./google";

type FetchLike = typeof fetch;

export type Mail = { to: string; subject: string; text: string; html: string };
export type Sender = { name: string; email: string };

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const wrap76 = (s: string) => s.replace(/(.{76})/g, "$1\r\n");
/** Intestazione con caratteri non ASCII: RFC 2047. */
const encodeHeader = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
// Impedisce l'iniezione di intestazioni tramite a-capo nei dati dell'utente.
const noCrlf = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

/** Messaggio RFC 5322 multipart/alternative, in base64url come richiede l'API Gmail. */
export function buildRawMessage(from: Sender, mail: Mail): string {
  const boundary = `imment_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  const lines = [
    `From: ${encodeHeader(noCrlf(from.name))} <${noCrlf(from.email)}>`,
    `To: ${noCrlf(mail.to)}`,
    `Subject: ${encodeHeader(noCrlf(mail.subject))}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(b64(mail.text)),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(b64(mail.html)),
    `--${boundary}--`,
    "",
  ];
  return Buffer.from(lines.join("\r\n"), "utf8").toString("base64url");
}

/** Invia dalla casella dell'utente che ha autorizzato l'app (ambito gmail.send). */
export async function sendGmail(
  args: { refreshToken: string; from: Sender; mail: Mail },
  fetchImpl: FetchLike = fetch,
): Promise<void> {
  const token = await getAccessToken(args.refreshToken, fetchImpl);
  const res = await fetchImpl("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: buildRawMessage(args.from, args.mail) }),
  });
  if (!res.ok) throw new Error(`Gmail: invio fallito (${res.status})`);
}
