import { jsonCors, preflight } from "@/lib/oauth/http";
import { origemPublica } from "@/lib/oauth/store";

export const dynamic = "force-dynamic";

/** RFC 8414: remote MCP authorization server metadata. */
export function GET(req: Request) {
  const base = origemPublica(req);
  return jsonCors({
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/api/oauth/token`,
    registration_endpoint: `${base}/api/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["leitura", "envio"],
  });
}

export const OPTIONS = preflight;
