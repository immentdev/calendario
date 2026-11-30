import { decryptSecret } from "@/lib/crypto";
import { sendGmail, type Mail, type Sender } from "@/lib/mail";

export type Mailer = (a: { refreshToken: string; from: Sender; mail: Mail }) => Promise<void>;

export const realMailer: Mailer = (a) => sendGmail({ ...a, refreshToken: decryptSecret(a.refreshToken) });

/**
 * Le email sono un di più rispetto alla prenotazione: se l'invio fallisce si registra l'errore
 * ma non si annulla nulla. Ritorna se l'invio è riuscito (serve ai promemoria, che vanno ritentati).
 */
export async function trySend(
  mailer: Mailer,
  conn: { refreshToken: string } | undefined | null,
  from: Sender,
  mail: Mail,
): Promise<boolean> {
  if (!conn) return false; // host senza Google collegato: nessuna casella da cui inviare
  try {
    await mailer({ refreshToken: conn.refreshToken, from, mail });
    return true;
  } catch (e) {
    console.error("email non inviata", mail.subject, e);
    return false;
  }
}
