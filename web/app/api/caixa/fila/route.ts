import { NextResponse } from "next/server";
import { filaDoDono } from "@/lib/caixa-dados";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/caixa/fila: only what the Inbox queue shows, so it updates without redoing the page. */
export async function GET() {
  return NextResponse.json(await filaDoDono());
}
