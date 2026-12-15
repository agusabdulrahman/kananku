import { NextResponse } from "next/server";
import { igualSeguro } from "@/lib/equipe/autenticar";
import { CONTROL_URL } from "@/lib/paths";

export const runtime = "nodejs";

/**
 * Proxy authenticated by Bearer token to the control API (127.0.0.1:4310),
 * meant for external integrations (e.g.: Radar) in the cloud — where only the panel
 * has a public port. Requires CONTROL_TOKEN to be set; without the env, the route denies everything
 * (fail closed). The panel Basic Auth does not apply here (see web/proxy.ts);
 * this route authentication is exclusively the Bearer.
 *
 * It only forwards simple read/send routes. `send-media-url` downloads the media from
 * a URL (the raw `/send-media`, which accepts a local file path, is NOT exposed).
 * `messages/<slug>` reads a conversation (prefix, the slug is the last segment).
 * `send` with `humano: true` replies 202 with a ticket (the delivery goes out later,
 * with human latency); `entregas[/<ticket>]` queries and `cancelar-envio`
 * cancels by jid or ticket.
 */
const ALLOWED = new Set([
  "health",
  "check-number",
  "send",
  "send-media-url",
  "react",
  "edit",
  "entregas",
  "cancelar-envio",
]);

async function proxy(req: Request, path: string[]): Promise<NextResponse> {
  const token = process.env.CONTROL_TOKEN;
  if (!token) {
    return NextResponse.json(
      { error: "CONTROL_TOKEN não configurado no servidor" },
      { status: 503 },
    );
  }
  if (!igualSeguro(req.headers.get("authorization") ?? "", `Bearer ${token}`)) {
    return NextResponse.json({ error: "não autorizado" }, { status: 401 });
  }
  const route = path.join("/");
  // Rejects traversal: a ".." segment would resolve outside the allowlist when the
  // URL is normalized (e.g.: messages/../send-media → /send-media, which exposes a local path).
  if (path.some((seg) => seg === "." || seg === "..")) {
    return NextResponse.json({ error: "rota inválida" }, { status: 400 });
  }
  const isMessages = route.startsWith("messages/") && path.length === 2;
  const isEntrega = route.startsWith("entregas/") && path.length === 2;
  if (!ALLOWED.has(route) && !isMessages && !isEntrega) {
    return NextResponse.json({ error: "rota não permitida" }, { status: 404 });
  }

  const search = new URL(req.url).search;
  let upstream: Response;
  try {
    upstream = await fetch(`${CONTROL_URL}/${route}${search}`, {
      method: req.method,
      headers: { "content-type": "application/json" },
      body: req.method === "GET" ? undefined : await req.text(),
    });
  } catch {
    return NextResponse.json({ error: "collector unreachable" }, { status: 502 });
  }
  const body = (await upstream.json().catch(() => ({ error: "resposta inválida" }))) as unknown;
  return NextResponse.json(body, { status: upstream.status });
}

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  return proxy(req, (await ctx.params).path);
}

export async function POST(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  return proxy(req, (await ctx.params).path);
}
