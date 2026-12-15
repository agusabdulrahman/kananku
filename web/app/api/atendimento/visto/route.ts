import { NextResponse } from "next/server";
import { atendenteDoPedido, exigirChat, irmaosLiberados, respostaDeErro } from "@/lib/equipe/acesso";
import { marcarVisto } from "@/lib/equipe/visto";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const body = (await req.json().catch(() => ({}))) as { slug?: unknown };
    const slug = typeof body.slug === "string" ? body.slug : "";
    exigirChat(a, slug);
    // The open conversation joins the released DM siblings: all of them are marked seen.
    const agora = new Date().toISOString();
    for (const s of await irmaosLiberados(a, slug)) await marcarVisto(a.usuario.login, s, agora);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return respostaDeErro(e);
  }
}
