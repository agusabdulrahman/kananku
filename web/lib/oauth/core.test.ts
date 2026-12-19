import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  DURACAO,
  emitirCodigo,
  ErroOAuth,
  estadoVazio,
  podar,
  redirectValido,
  registrarCliente,
  renovar,
  revogar,
  trocarCodigo,
  validarAcesso,
  validarAutorizacao,
} from "./core";

const T0 = 1_800_000_000_000;
const VOLTA = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER = "um-verificador-bem-comprido-com-mais-de-43-caracteres-0123456789";
const DESAFIO = createHash("sha256").update(VERIFIER).digest("base64url");

function preparar() {
  const e = estadoVazio();
  const { client_id } = registrarCliente(e, { client_name: "Claude", redirect_uris: [VOLTA] }, T0);
  return { e, clientId: client_id };
}

const pedido = (clientId: string) => ({
  clientId,
  redirectUri: VOLTA,
  desafio: DESAFIO,
  metodo: "S256",
});

describe("registro", () => {
  it("accepts https and localhost, refuses public http and a fragment", () => {
    expect(redirectValido(VOLTA)).toBe(true);
    expect(redirectValido("http://localhost:3000/cb")).toBe(true);
    expect(redirectValido("http://exemplo.com/cb")).toBe(false);
    expect(redirectValido("https://exemplo.com/cb#x")).toBe(false);
    expect(redirectValido("javascript:alert(1)")).toBe(false);
  });

  it("refuses a client without a valid redirect", () => {
    expect(() => registrarCliente(estadoVazio(), { redirect_uris: ["http://mal.com"] }, T0)).toThrow(ErroOAuth);
    expect(() => registrarCliente(estadoVazio(), {}, T0)).toThrow(ErroOAuth);
  });

  it("without a name, uses the redirect's host", () => {
    const e = estadoVazio();
    const { cliente } = registrarCliente(e, { redirect_uris: [VOLTA] }, T0);
    expect(cliente.nome).toBe("claude.ai");
  });
});

describe("authorization", () => {
  it("requires a known client, a registered redirect and PKCE S256", () => {
    const { e, clientId } = preparar();
    expect(validarAutorizacao(e, pedido(clientId)).nome).toBe("Claude");
    expect(() => validarAutorizacao(e, { ...pedido(clientId), clientId: "outro" })).toThrow(/Unknown/);
    expect(() => validarAutorizacao(e, { ...pedido(clientId), redirectUri: "https://mal.com/cb" })).toThrow(
      /redirect_uri/,
    );
    expect(() => validarAutorizacao(e, { ...pedido(clientId), metodo: "plain" })).toThrow(/PKCE/);
  });
});

describe("fluxo completo", () => {
  it("the code becomes tokens, access is valid with the given scope and the code cannot be used twice", () => {
    const { e, clientId } = preparar();
    const code = emitirCodigo(e, { ...pedido(clientId), escopo: "leitura" }, T0);
    const t = trocarCodigo(e, { code, verifier: VERIFIER, clientId, redirectUri: VOLTA }, T0 + 1000);
    expect(t.scope).toBe("leitura");
    expect(validarAcesso(e, t.access_token, T0 + 2000)?.escopo).toBe("leitura");
    expect(() => trocarCodigo(e, { code, verifier: VERIFIER, clientId, redirectUri: VOLTA }, T0 + 3000)).toThrow(
      /Invalid/,
    );
    // Nada em claro no estado.
    expect(JSON.stringify(e)).not.toContain(t.access_token);
    expect(JSON.stringify(e)).not.toContain(code);
  });

  it("wrong verifier, expired code or one from another client do not pass", () => {
    const { e, clientId } = preparar();
    const c1 = emitirCodigo(e, { ...pedido(clientId), escopo: "envio" }, T0);
    expect(() => trocarCodigo(e, { code: c1, verifier: "errado", clientId, redirectUri: VOLTA }, T0)).toThrow(
      /verifier/,
    );
    const c2 = emitirCodigo(e, { ...pedido(clientId), escopo: "envio" }, T0);
    expect(() =>
      trocarCodigo(e, { code: c2, verifier: VERIFIER, clientId, redirectUri: VOLTA }, T0 + DURACAO.codigo + 1),
    ).toThrow(/expired/);
    const c3 = emitirCodigo(e, { ...pedido(clientId), escopo: "envio" }, T0);
    expect(() => trocarCodigo(e, { code: c3, verifier: VERIFIER, clientId: "x", redirectUri: VOLTA }, T0)).toThrow(
      /another client/,
    );
  });

  it("the access token expires; renewal rotates the pair and invalidates the old one", () => {
    const { e, clientId } = preparar();
    const code = emitirCodigo(e, { ...pedido(clientId), escopo: "envio" }, T0);
    const t1 = trocarCodigo(e, { code, verifier: VERIFIER, clientId, redirectUri: VOLTA }, T0);
    expect(validarAcesso(e, t1.access_token, T0 + DURACAO.acesso + 1)).toBeNull();
    const t2 = renovar(e, { refreshToken: t1.refresh_token, clientId }, T0 + DURACAO.acesso + 1);
    expect(t2.scope).toBe("envio");
    expect(validarAcesso(e, t2.access_token, T0 + DURACAO.acesso + 2)?.escopo).toBe("envio");
    expect(() => renovar(e, { refreshToken: t1.refresh_token, clientId }, T0 + DURACAO.acesso + 3)).toThrow(
      /refresh/,
    );
  });

  it("revoking drops access and renewal of the grant", () => {
    const { e, clientId } = preparar();
    const code = emitirCodigo(e, { ...pedido(clientId), escopo: "leitura" }, T0);
    const t = trocarCodigo(e, { code, verifier: VERIFIER, clientId, redirectUri: VOLTA }, T0);
    const acesso = validarAcesso(e, t.access_token, T0);
    expect(acesso).not.toBeNull();
    expect(revogar(e, acesso?.concessao ?? "")).toBe(true);
    expect(validarAcesso(e, t.access_token, T0)).toBeNull();
    expect(() => renovar(e, { refreshToken: t.refresh_token, clientId }, T0)).toThrow();
  });
});

describe("podar", () => {
  it("removes expired ones and clients never authorized after 1 day", () => {
    const { e, clientId } = preparar();
    emitirCodigo(e, { ...pedido(clientId), escopo: "leitura" }, T0);
    podar(e, T0 + 2 * 24 * 60 * 60_000);
    expect(Object.keys(e.codigos)).toHaveLength(0);
    expect(e.clientes[clientId]).toBeUndefined();
  });
});
