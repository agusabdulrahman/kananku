import { validarAcesso } from "@/lib/oauth/core";
import { CORS, preflight } from "@/lib/oauth/http";
import { comEstado, origemPublica } from "@/lib/oauth/store";

export const dynamic = "force-dynamic";

/** MCP process in HTTP mode, only on 127.0.0.1 (see web/mcp/server.ts and start:cloud). */
const MCP_INTERNO = `http://127.0.0.1:${process.env.WAC_MCP_HTTP_PORT ?? "4320"}/mcp`;

function naoAutorizado(req: Request, tinhaToken: boolean) {
  const meta = `${origemPublica(req)}/.well-known/oauth-protected-resource`;
  return new Response(JSON.stringify({ error: "invalid_token" }), {
    status: 401,
    headers: {
      ...CORS,
      "content-type": "application/json",
      "access-control-expose-headers": "www-authenticate",
      "www-authenticate": tinhaToken
        ? `Bearer error="invalid_token", resource_metadata="${meta}"`
        : `Bearer resource_metadata="${meta}"`,
    },
  });
}

async function autenticar(req: Request) {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "");
  if (!m?.[1]) return { acesso: null, tinhaToken: false };
  const token = m[1].trim();
  const acesso = await comEstado((e, agora) => validarAcesso(e, token, agora));
  return { acesso, tinhaToken: true };
}

/**
 * Remote MCP (Streamable HTTP, sessionless): validates the OAuth token and forwards the
 * call to the internal process with the scope granted by the owner.
 */
export async function POST(req: Request) {
  const { acesso, tinhaToken } = await autenticar(req);
  if (!acesso) return naoAutorizado(req, tinhaToken);
  try {
    const r = await fetch(MCP_INTERNO, {
      method: "POST",
      headers: {
        "content-type": req.headers.get("content-type") ?? "application/json",
        accept: req.headers.get("accept") ?? "application/json, text/event-stream",
        ...(req.headers.get("mcp-protocol-version")
          ? { "mcp-protocol-version": req.headers.get("mcp-protocol-version") as string }
          : {}),
        "x-wac-escopo": acesso.escopo,
      },
      body: await req.text(),
      signal: req.signal,
    });
    return new Response(r.body, {
      status: r.status,
      headers: { ...CORS, "content-type": r.headers.get("content-type") ?? "application/json" },
    });
  } catch {
    return new Response(
      JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "MCP unavailable on the server." }, id: null }),
      { status: 502, headers: { ...CORS, "content-type": "application/json" } },
    );
  }
}

async function semSessao(req: Request) {
  const { acesso, tinhaToken } = await autenticar(req);
  if (!acesso) return naoAutorizado(req, tinhaToken);
  return new Response(null, { status: 405, headers: { ...CORS, allow: "POST" } });
}

export const GET = semSessao;
export const DELETE = semSessao;
export const OPTIONS = preflight;
