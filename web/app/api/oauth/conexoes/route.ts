import { NextResponse } from "next/server";
import { revogar } from "@/lib/oauth/core";
import { ehDono } from "@/lib/oauth/dono";
import { comEstado, origemPublica } from "@/lib/oauth/store";

export const dynamic = "force-dynamic";

/** Apps connected to the remote MCP (OAuth grants) and the URL to connect a new one. */
export async function GET(req: Request) {
  if (!(await ehDono())) return NextResponse.json({ error: "Sem acesso." }, { status: 403 });
  const conexoes = await comEstado(
    (e) =>
      Object.entries(e.concessoes)
        .map(([id, c]) => ({
          id,
          app: e.clientes[c.clientId]?.nome ?? "App removido",
          escopo: c.escopo,
          criadaEm: new Date(c.criadaEm).toISOString(),
          usadaEm: c.usadaEm ? new Date(c.usadaEm).toISOString() : null,
        }))
        .sort((a, b) => b.criadaEm.localeCompare(a.criadaEm)),
    false,
  );
  return NextResponse.json({ url: `${origemPublica(req)}/mcp`, conexoes });
}

/** Disconnects an app: the grant and all its tokens stop being valid immediately. */
export async function DELETE(req: Request) {
  if (!(await ehDono())) return NextResponse.json({ error: "Sem acesso." }, { status: 403 });
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const ok = await comEstado((e) => revogar(e, id));
  return ok
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: "Conexão não encontrada." }, { status: 404 });
}
