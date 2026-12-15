import { cookies, headers } from "next/headers";
import { credenciaisDoDono, quemDoPedido, SESSION_COOKIE } from "../equipe/autenticar";

/**
 * Only the owner authorizes an MCP client. With no credentials configured (local dev)
 * the whole panel is open, and this check follows.
 */
export async function ehDono(): Promise<boolean> {
  const cred = credenciaisDoDono();
  if (!cred) return true;
  const h = await headers();
  const c = await cookies();
  const quem = await quemDoPedido(h.get("authorization"), c.get(SESSION_COOKIE)?.value, cred);
  return quem?.papel === "dono";
}
