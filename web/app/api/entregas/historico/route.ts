import { NextResponse } from "next/server";
import { eventosDaConversa } from "@/lib/caixa-dados";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SAFE = /^[A-Za-z0-9._-]+$/;

/**
 * GET /api/entregas/historico?slug=&desde=: transitions of the AI deliveries in a
 * conversation, so the timeline can number the bubbles and warn about what did not go out.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const slug = url.searchParams.get("slug") ?? "";
  if (!SAFE.test(slug)) return NextResponse.json({ error: "slug inválido" }, { status: 400 });
  const desde = url.searchParams.get("desde") ?? "";
  return NextResponse.json({ eventos: await eventosDaConversa(slug, desde) });
}
