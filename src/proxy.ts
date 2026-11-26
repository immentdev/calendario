import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// Controllo ottimistico: se manca il cookie di sessione si rimanda al login.
// La verifica vera (auth()) resta nelle pagine e nelle azioni lato server.
export function proxy(request: NextRequest) {
  const hasSession =
    request.cookies.has("authjs.session-token") ||
    request.cookies.has("__Secure-authjs.session-token");
  if (!hasSession) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  return NextResponse.next();
}

export const config = { matcher: ["/dashboard/:path*"] };
