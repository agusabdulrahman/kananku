import { NextResponse } from "next/server";
import { emitirCodigo, ErroOAuth, type Escopo } from "@/lib/oauth/core";
import { ehDono } from "@/lib/oauth/dono";
import { comEstado, origemPublica } from "@/lib/oauth/store";

export const dynamic = "force-dynamic";

/**
 * Decision of the authorization screen: allow (with the chosen scope) or deny.
 * Replies with a redirect to the redirect_uri already registered by the client.
 */
export async function POST(req: Request) {
  // Form from this panel only: blocks a forged POST from another site.
  const origem = req.headers.get("origin");
  if (origem && origem !== origemPublica(req) && origem !== new URL(req.url).origin) {
    return new NextResponse("Origin not allowed.", { status: 403 });
  }
  if (!(await ehDono())) return new NextResponse("Only the panel owner can authorize connections.", { status: 403 });

  const f = await req.formData();
  const campo = (k: string) => {
    const v = f.get(k);
    return typeof v === "string" ? v : "";
  };
  const pedido = {
    clientId: campo("client_id"),
    redirectUri: campo("redirect_uri"),
    desafio: campo("code_challenge"),
    metodo: campo("code_challenge_method"),
  };
  const estado = campo("state");
  try {
    const volta = new URL(pedido.redirectUri);
    if (campo("decisao") !== "permitir") {
      await comEstado((e) => {
        // Validates before returning anything to the redirect_uri.
        if (!e.clientes[pedido.clientId]?.redirectUris.includes(pedido.redirectUri)) {
          throw new ErroOAuth("invalid_request", "redirect_uri not registered.");
        }
      }, false);
      volta.searchParams.set("error", "access_denied");
    } else {
      const escopo: Escopo = campo("escopo") === "envio" ? "envio" : "leitura";
      const code = await comEstado((e, agora) => emitirCodigo(e, { ...pedido, escopo }, agora));
      volta.searchParams.set("code", code);
    }
    if (estado) volta.searchParams.set("state", estado);
    return NextResponse.redirect(volta, 303);
  } catch (err) {
    const msg = err instanceof ErroOAuth ? err.descricao : "Invalid authorization request.";
    return new NextResponse(msg, { status: 400 });
  }
}
