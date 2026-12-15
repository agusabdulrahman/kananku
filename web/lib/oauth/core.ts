import { createHash, randomBytes } from "node:crypto";

/**
 * Minimal OAuth 2.1 server for the remote MCP (connector of claude.ai and
 * other MCP clients): dynamic client registration, authorization code
 * with PKCE (S256) and tokens with renewal. Pure rules over in-memory
 * state; the `store` is what persists.
 *
 * Nothing leaves the state in the clear: code, access token and refresh token are
 * stored only as sha256.
 */

export type Escopo = "leitura" | "envio";
export const ESCOPOS: readonly Escopo[] = ["leitura", "envio"];

export interface Cliente {
  nome: string;
  redirectUris: string[];
  criadoEm: number;
}

interface Codigo {
  clientId: string;
  redirectUri: string;
  desafio: string;
  escopo: Escopo;
  expira: number;
}

interface Token {
  tipo: "acesso" | "renovacao";
  clientId: string;
  escopo: Escopo;
  expira: number;
  /** Originating grant: revoking the grant brings down all of its tokens. */
  concessao: string;
}

export interface Concessao {
  clientId: string;
  escopo: Escopo;
  criadaEm: number;
  usadaEm?: number;
}

export interface EstadoOAuth {
  clientes: Record<string, Cliente>;
  codigos: Record<string, Codigo>;
  tokens: Record<string, Token>;
  concessoes: Record<string, Concessao>;
}

export const estadoVazio = (): EstadoOAuth => ({
  clientes: {},
  codigos: {},
  tokens: {},
  concessoes: {},
});

export const DURACAO = {
  codigo: 5 * 60_000,
  acesso: 60 * 60_000,
  renovacao: 60 * 24 * 60 * 60_000,
};

export class ErroOAuth extends Error {
  constructor(
    readonly codigo: string,
    readonly descricao: string,
    readonly status = 400,
  ) {
    super(descricao);
  }
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const aleatorio = (bytes = 32) => randomBytes(bytes).toString("base64url");

/** Acceptable redirect_uri: https on any host, or http only on localhost (local clients). */
export function redirectValido(uri: string): boolean {
  try {
    const u = new URL(uri);
    if (u.hash) return false;
    if (u.protocol === "https:") return true;
    return u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

/** Dynamic registration (RFC 7591), public clients only (no secret, with PKCE). */
export function registrarCliente(
  e: EstadoOAuth,
  pedido: { client_name?: unknown; redirect_uris?: unknown },
  agora: number,
): { client_id: string; cliente: Cliente } {
  const uris = Array.isArray(pedido.redirect_uris)
    ? pedido.redirect_uris.filter((u): u is string => typeof u === "string")
    : [];
  if (!uris.length || uris.length > 10 || !uris.every(redirectValido)) {
    throw new ErroOAuth("invalid_redirect_uri", "redirect_uris precisa de 1 a 10 URLs https.");
  }
  const nome =
    typeof pedido.client_name === "string" && pedido.client_name.trim()
      ? pedido.client_name.trim().slice(0, 80)
      : new URL(uris[0] as string).host;
  const client_id = aleatorio(18);
  const cliente = { nome, redirectUris: uris, criadoEm: agora };
  e.clientes[client_id] = cliente;
  return { client_id, cliente };
}

export interface PedidoAutorizacao {
  clientId: string;
  redirectUri: string;
  desafio: string;
  metodo: string;
  estado?: string;
}

/** Validates the /authorize parameters. An error here does NOT go back to the redirect_uri (it may be forged). */
export function validarAutorizacao(e: EstadoOAuth, p: Partial<PedidoAutorizacao>): Cliente {
  const cliente = p.clientId ? e.clientes[p.clientId] : undefined;
  if (!cliente) throw new ErroOAuth("invalid_client", "Cliente desconhecido. Reconecte pelo app.");
  if (!p.redirectUri || !cliente.redirectUris.includes(p.redirectUri)) {
    throw new ErroOAuth("invalid_request", "redirect_uri não registrado para este cliente.");
  }
  if (!p.desafio || p.metodo !== "S256") {
    throw new ErroOAuth("invalid_request", "PKCE com S256 é obrigatório.");
  }
  return cliente;
}

export function emitirCodigo(
  e: EstadoOAuth,
  p: PedidoAutorizacao & { escopo: Escopo },
  agora: number,
): string {
  validarAutorizacao(e, p);
  const code = aleatorio();
  e.codigos[sha(code)] = {
    clientId: p.clientId,
    redirectUri: p.redirectUri,
    desafio: p.desafio,
    escopo: p.escopo,
    expira: agora + DURACAO.codigo,
  };
  return code;
}

export interface Tokens {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: Escopo;
}

function emitirTokens(e: EstadoOAuth, clientId: string, escopo: Escopo, concessao: string, agora: number): Tokens {
  const acesso = aleatorio();
  const renovacao = aleatorio();
  e.tokens[sha(acesso)] = { tipo: "acesso", clientId, escopo, concessao, expira: agora + DURACAO.acesso };
  e.tokens[sha(renovacao)] = {
    tipo: "renovacao",
    clientId,
    escopo,
    concessao,
    expira: agora + DURACAO.renovacao,
  };
  return {
    access_token: acesso,
    token_type: "Bearer",
    expires_in: DURACAO.acesso / 1000,
    refresh_token: renovacao,
    scope: escopo,
  };
}

/** grant_type=authorization_code: single-use code + PKCE verification. */
export function trocarCodigo(
  e: EstadoOAuth,
  p: { code?: string; verifier?: string; clientId?: string; redirectUri?: string },
  agora: number,
): Tokens {
  const chave = p.code ? sha(p.code) : "";
  const c = e.codigos[chave];
  delete e.codigos[chave];
  if (!c || c.expira < agora) throw new ErroOAuth("invalid_grant", "Código inválido ou expirado.");
  if (c.clientId !== p.clientId || c.redirectUri !== p.redirectUri) {
    throw new ErroOAuth("invalid_grant", "Código emitido para outro cliente.");
  }
  const desafio = createHash("sha256")
    .update(p.verifier ?? "")
    .digest("base64url");
  if (!p.verifier || desafio !== c.desafio) throw new ErroOAuth("invalid_grant", "code_verifier não confere.");
  const concessao = aleatorio(12);
  e.concessoes[concessao] = { clientId: c.clientId, escopo: c.escopo, criadaEm: agora };
  return emitirTokens(e, c.clientId, c.escopo, concessao, agora);
}

/** grant_type=refresh_token: rotates the pair (the old refresh token dies). */
export function renovar(
  e: EstadoOAuth,
  p: { refreshToken?: string; clientId?: string },
  agora: number,
): Tokens {
  const chave = p.refreshToken ? sha(p.refreshToken) : "";
  const t = e.tokens[chave];
  if (!t || t.tipo !== "renovacao" || t.expira < agora || !e.concessoes[t.concessao]) {
    throw new ErroOAuth("invalid_grant", "Token de renovação inválido ou expirado.");
  }
  if (t.clientId !== p.clientId) throw new ErroOAuth("invalid_grant", "Token de outro cliente.");
  delete e.tokens[chave];
  return emitirTokens(e, t.clientId, t.escopo, t.concessao, agora);
}

/** Validates the Bearer of a call to /mcp. */
export function validarAcesso(
  e: EstadoOAuth,
  token: string,
  agora: number,
): { escopo: Escopo; clientId: string; concessao: string } | null {
  const t = e.tokens[sha(token)];
  if (!t || t.tipo !== "acesso" || t.expira < agora) return null;
  const c = e.concessoes[t.concessao];
  if (!c) return null;
  c.usadaEm = agora;
  return { escopo: t.escopo, clientId: t.clientId, concessao: t.concessao };
}

/** Revokes a grant and all of its tokens. */
export function revogar(e: EstadoOAuth, concessao: string): boolean {
  if (!e.concessoes[concessao]) return false;
  delete e.concessoes[concessao];
  for (const [k, t] of Object.entries(e.tokens)) if (t.concessao === concessao) delete e.tokens[k];
  return true;
}

/** Removes what expired (codes, tokens) and clients that never became a grant within 1 day. */
export function podar(e: EstadoOAuth, agora: number): void {
  for (const [k, c] of Object.entries(e.codigos)) if (c.expira < agora) delete e.codigos[k];
  for (const [k, t] of Object.entries(e.tokens)) if (t.expira < agora) delete e.tokens[k];
  const emUso = new Set(Object.values(e.concessoes).map((c) => c.clientId));
  for (const [id, c] of Object.entries(e.clientes)) {
    if (!emUso.has(id) && agora - c.criadoEm > 24 * 60 * 60_000) delete e.clientes[id];
  }
}
