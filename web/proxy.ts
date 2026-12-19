import { type NextRequest, NextResponse } from "next/server";
import { credenciaisDoDono, quemDoPedido, SESSION_COOKIE } from "@/lib/equipe/autenticar";
import { decidir, ehNavegacao } from "@/lib/equipe/politica";

/**
 * Panel authentication and authorization. Active ONLY when PANEL_USER and
 * PANEL_PASS are defined (in the cloud); without them (local dev) it stays open.
 *
 * Who gets in:
 *  - owner: Basic Auth by header (remote MCP, sync, standby, CI) or session cookie;
 *  - attendant: session cookie of an active team account.
 *
 * Deny by default: the attendant only reaches the support area (see
 * lib/equipe/politica). Identity does not travel by header to the routes: each
 * route or page that needs to know who it is revalidates the cookie on its own.
 *
 * Runs in the Node runtime (the default for the proxy in Next 16), so it can read the
 * accounts file.
 */
export async function proxy(req: NextRequest) {
  const cred = credenciaisDoDono();
  if (!cred) return NextResponse.next();

  const quem = await quemDoPedido(
    req.headers.get("authorization"),
    req.cookies.get(SESSION_COOKIE)?.value,
    cred,
  );
  const d = decidir(quem, req.nextUrl.pathname, ehNavegacao(req.headers, req.method));

  if (d.tipo === "login") {
    const login = new URL("/login", req.url);
    const dest = req.nextUrl.pathname + req.nextUrl.search;
    if (dest !== "/") login.searchParams.set("next", dest);
    return NextResponse.redirect(login);
  }
  if (d.tipo === "redirecionar") return NextResponse.redirect(new URL(d.para, req.url));
  if (d.tipo === "negar") {
    // No WWW-Authenticate: it is what triggers the browser's native popup.
    return new NextResponse(d.status === 401 ? "Authentication required." : "No access.", {
      status: d.status,
    });
  }

  return NextResponse.next();
}

export const config = {
  // protects everything, except: Next's static assets, favicon, the control API
  // proxy, the public v1 API and the remote MCP (with its own Bearer auth;
  // the MCP uses OAuth: discovery, registration and token stay open, the authorization
  // screen does not), the
  // login flow (password, Google and code: they are how the session is born) and
  // logout, the manifest and the icons (the manifest fetch has no
  // cookies; without it "Install app" does not show up) and the privacy policy
  // (Google's consent screen requires a public link).
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|api/control(?:/|$)|api/v1(?:/|$)|mcp$|\\.well-known/oauth-|api/oauth/(?:register|token)$|api/login(?:/|$)|api/checkout(?:/|$)|api/logout$|login$|privacidade$|manifest.webmanifest|icon-192.png|icon-512.png|apple-touch-icon.png).*)",
  ],
};
