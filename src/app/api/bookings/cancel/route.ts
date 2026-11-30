import { z } from "zod";
import { NotActiveError, NotFoundError, cancelByToken } from "@/lib/manage";

const Body = z.object({ token: z.string().min(8).max(64) });

export async function POST(request: Request) {
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Richiesta non valida" }, { status: 400 });
  try {
    await cancelByToken(body.data.token);
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof NotFoundError) return Response.json({ error: "not_found" }, { status: 404 });
    if (e instanceof NotActiveError) return Response.json({ error: "not_active" }, { status: 409 });
    console.error("cancel error", e);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
