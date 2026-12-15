import { renovar, trocarCodigo } from "@/lib/oauth/core";
import { erroOAuth, jsonCors, preflight } from "@/lib/oauth/http";
import { comEstado } from "@/lib/oauth/store";

export const dynamic = "force-dynamic";

async function lerCorpo(req: Request): Promise<Record<string, string>> {
  const tipo = req.headers.get("content-type") ?? "";
  if (tipo.includes("application/json")) {
    const j = (await req.json()) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(j).map(([k, v]) => [k, String(v ?? "")]));
  }
  return Object.fromEntries(new URLSearchParams(await req.text()));
}

/** Token endpoint: exchanges the code (PKCE) or renews the pair. */
export async function POST(req: Request) {
  let p: Record<string, string>;
  try {
    p = await lerCorpo(req);
  } catch {
    return jsonCors({ error: "invalid_request", error_description: "Corpo inválido." }, 400);
  }
  try {
    if (p.grant_type === "authorization_code") {
      const tokens = await comEstado((e, agora) =>
        trocarCodigo(
          e,
          { code: p.code, verifier: p.code_verifier, clientId: p.client_id, redirectUri: p.redirect_uri },
          agora,
        ),
      );
      return jsonCors(tokens);
    }
    if (p.grant_type === "refresh_token") {
      const tokens = await comEstado((e, agora) =>
        renovar(e, { refreshToken: p.refresh_token, clientId: p.client_id }, agora),
      );
      return jsonCors(tokens);
    }
    return jsonCors({ error: "unsupported_grant_type", error_description: "Use authorization_code ou refresh_token." }, 400);
  } catch (err) {
    return erroOAuth(err);
  }
}

export const OPTIONS = preflight;
