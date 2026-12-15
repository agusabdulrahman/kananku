import { registrarCliente } from "@/lib/oauth/core";
import { erroOAuth, jsonCors, preflight } from "@/lib/oauth/http";
import { comEstado } from "@/lib/oauth/store";

export const dynamic = "force-dynamic";

/** Dynamic client registration (RFC 7591). Registering does not grant access: only the owner authorizes. */
export async function POST(req: Request) {
  let pedido: Record<string, unknown>;
  try {
    pedido = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonCors({ error: "invalid_client_metadata", error_description: "JSON inválido." }, 400);
  }
  try {
    const { client_id, cliente } = await comEstado((e, agora) => registrarCliente(e, pedido, agora));
    return jsonCors(
      {
        client_id,
        client_id_issued_at: Math.floor(cliente.criadoEm / 1000),
        client_name: cliente.nome,
        redirect_uris: cliente.redirectUris,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      },
      201,
    );
  } catch (err) {
    return erroOAuth(err);
  }
}

export const OPTIONS = preflight;
