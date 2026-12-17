"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { NotActiveError, NotFoundError, cancelBookingByHost } from "@/lib/manage";

/** Annulla una prenotazione dell'utente loggato (l'host è sempre quello della sessione). */
export async function cancelBookingAction(bookingId: string): Promise<{ ok: boolean; error?: string }> {
  const session = await auth();
  if (!session?.user) return { ok: false, error: "Non autenticato" };
  try {
    await cancelBookingByHost(bookingId, session.user.id);
    revalidatePath("/dashboard", "layout");
    return { ok: true };
  } catch (e) {
    if (e instanceof NotFoundError) return { ok: false, error: "Prenotazione non trovata" };
    if (e instanceof NotActiveError) return { ok: false, error: "Prenotazione non più modificabile" };
    console.error("cancelBookingAction", e);
    return { ok: false, error: "Errore, riprova" };
  }
}
