import { NextResponse } from "next/server";
import { ErroOAuth } from "./core";

/** Open CORS: these routes do not use cookies, and MCP clients in the browser do the discovery. */
export const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, mcp-protocol-version",
};

export const preflight = () => new NextResponse(null, { status: 204, headers: CORS });

export function jsonCors(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return NextResponse.json(body, {
    status,
    headers: { ...CORS, "cache-control": "no-store", ...extra },
  });
}

export function erroOAuth(err: unknown) {
  if (err instanceof ErroOAuth) {
    return jsonCors({ error: err.codigo, error_description: err.descricao }, err.status);
  }
  return jsonCors({ error: "server_error", error_description: "Internal error." }, 500);
}
