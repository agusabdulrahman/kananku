import { jsonCors, preflight } from "@/lib/oauth/http";
import { origemPublica } from "@/lib/oauth/store";

export const dynamic = "force-dynamic";

/** RFC 9728: /mcp is protected by this very panel as the authorization server. */
export function GET(req: Request) {
  const base = origemPublica(req);
  return jsonCors({
    resource: `${base}/mcp`,
    authorization_servers: [base],
    scopes_supported: ["leitura", "envio"],
    bearer_methods_supported: ["header"],
    resource_name: "kananku",
  });
}

export const OPTIONS = preflight;
