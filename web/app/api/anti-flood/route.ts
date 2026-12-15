import { NextResponse } from "next/server";
import { CONTROL_URL } from "@/lib/paths";

export const runtime = "nodejs";

/**
 * GET /api/anti-flood — chats with automatic sending blocked by anti-flood.
 * POST /api/anti-flood {alvo} — releases a chat (jid, slug, number or "todos").
 * It is what the MCP liberar_anti_flood tool uses.
 */
export async function GET() {
  try {
    const res = await fetch(`${CONTROL_URL}/anti-flood`);
    const data = (await res.json()) as unknown;
    return NextResponse.json(data, { status: res.status });
  } catch {
    return NextResponse.json({ error: "Coletor offline." }, { status: 502 });
  }
}

export async function POST(req: Request) {
  let body: { alvo?: string };
  try {
    body = (await req.json()) as { alvo?: string };
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }
  if (!body.alvo?.trim()) {
    return NextResponse.json({ error: "alvo é obrigatório" }, { status: 400 });
  }
  try {
    const res = await fetch(`${CONTROL_URL}/anti-flood/liberar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ alvo: body.alvo }),
    });
    const data = (await res.json()) as unknown;
    return NextResponse.json(data, { status: res.status });
  } catch {
    return NextResponse.json({ error: "Coletor offline." }, { status: 502 });
  }
}
