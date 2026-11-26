import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { appUrl, buildConnectUrl } from "@/lib/google";

/** Avvia il collegamento del Google Calendar dell'utente loggato. */
export async function GET() {
  const session = await auth();
  if (!session?.user) return NextResponse.redirect(`${appUrl()}/login`);

  const state = randomBytes(24).toString("base64url");
  (await cookies()).set("g_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: appUrl().startsWith("https://"),
    maxAge: 600,
    path: "/api/google",
  });
  return NextResponse.redirect(buildConnectUrl(state, session.user.email ?? undefined));
}
