import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { db, schema } from "@/db";
import { encryptSecret } from "@/lib/crypto";
import { appUrl, exchangeCode } from "@/lib/google";

const safeEqual = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function GET(request: Request) {
  const back = (q: string) => NextResponse.redirect(`${appUrl()}/dashboard/integrations?${q}`);
  const session = await auth();
  if (!session?.user) return NextResponse.redirect(`${appUrl()}/login`);

  const params = new URL(request.url).searchParams;
  const jar = await cookies();
  const expected = jar.get("g_state")?.value;
  jar.delete({ name: "g_state", path: "/api/google" });

  const state = params.get("state");
  // Il parametro `state` deve coincidere col cookie impostato da /connect (protezione CSRF).
  if (!expected || !state || !safeEqual(state, expected)) return back("google=state");
  if (params.get("error")) return back("google=denied");
  const code = params.get("code");
  if (!code) return back("google=error");

  try {
    const { refreshToken, scope } = await exchangeCode(code);
    const values = { refreshToken: encryptSecret(refreshToken), scope, updatedAt: new Date() };
    await db
      .insert(schema.calendarConnections)
      .values({ userId: session.user.id, ...values })
      .onConflictDoUpdate({ target: schema.calendarConnections.userId, set: values });
    return back("google=connected");
  } catch (e) {
    console.error("google callback error", e);
    return back("google=error");
  }
}
