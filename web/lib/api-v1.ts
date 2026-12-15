import { createHash, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { ErroAntiFlood } from "@/lib/anti-flood-feedback";
import { DATA_DIR } from "@/lib/paths";

/**
 * Core of the public v1 API: Bearer authentication with scope, optional CORS,
 * rate limiting, write idempotency and a single response format.
 *
 * Why it exists, if the panel already has routes: the panel routes were born for the
 * panel itself — they authenticate by Basic/cookie, have verb names (`/api/send`,
 * `/api/edit-message`) and formats that change as the screen needed. This is
 * the stable surface for external consumption, with a versioned contract.
 */

export type Escopo = "read" | "write";

interface TokenRegistrado {
  id: string;
  nome: string;
  /** sha256 of the token in hex — the raw value only exists at the moment it is generated. */
  hash: string;
  escopos: Escopo[];
  criadoEm: string;
  revogadoEm?: string | null;
}

const ARQUIVO_TOKENS = join(DATA_DIR, "api-tokens.json");

// Token cache with content-based invalidation: re-reading the file on every request
// would be pointless I/O, but holding it in memory forever would make a revocation only
// take effect on the next deploy.
let cacheTokens: { emMs: number; lista: TokenRegistrado[] } | null = null;
const TTL_CACHE_MS = 10_000;

async function carregarTokens(): Promise<TokenRegistrado[]> {
  const agora = Date.now();
  if (cacheTokens && agora - cacheTokens.emMs < TTL_CACHE_MS) return cacheTokens.lista;
  let lista: TokenRegistrado[] = [];
  try {
    const bruto = JSON.parse(await readFile(ARQUIVO_TOKENS, "utf8")) as {
      tokens?: TokenRegistrado[];
    };
    lista = (bruto.tokens ?? []).filter((t) => !t.revogadoEm);
  } catch {
    lista = []; // no file = no valid credential (fail closed)
  }
  cacheTokens = { emMs: agora, lista };
  return lista;
}

export function hashDeToken(cru: string): string {
  return createHash("sha256").update(cru, "utf8").digest("hex");
}

/** Constant-time comparison — avoids telling tokens apart by response time. */
function iguais(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

async function autenticar(req: Request): Promise<TokenRegistrado | null> {
  const header = req.headers.get("authorization") ?? "";
  const [esquema, valor] = header.split(" ");
  if (esquema !== "Bearer" || !valor) return null;
  const hash = hashDeToken(valor);
  for (const t of await carregarTokens()) {
    if (iguais(t.hash, hash)) return t;
  }
  return null;
}

// ── Rate limit ────────────────────────────────────────────────────────────
// Fixed window per token, in memory. Enough to contain a client with a runaway
// loop; it does not aim to be a defense against distributed abuse.
const JANELA_MS = 60_000;
export const TETO_PADRAO_REQUISICOES = 120;

function inteiroPositivo(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

/**
 * Reads `WAC_API_RATE_LIMIT`. Absent, empty, non-numeric or < 1 falls back to the default (120):
 * without this `Number("abc")` gives NaN (every request after the first gets a 429) and
 * `Number("")` gives 0.
 */
export function parseRateLimit(raw: string | undefined): number {
  return inteiroPositivo(raw) ?? TETO_PADRAO_REQUISICOES;
}

function lerTeto(raw: string | undefined): number {
  const teto = parseRateLimit(raw);
  // Runs on module load, so the warning comes out only once.
  if (raw !== undefined && inteiroPositivo(raw) === null) {
    console.warn(
      `[api-v1] WAC_API_RATE_LIMIT=${JSON.stringify(raw)} inválido, usando ${teto} requisições/min`,
    );
  }
  return teto;
}

const TETO_PADRAO = lerTeto(process.env.WAC_API_RATE_LIMIT);
const contadores = new Map<string, { ate: number; usos: number }>();

function dentroDoLimite(tokenId: string): { ok: boolean; restante: number; resetEm: number } {
  const agora = Date.now();
  let atual = contadores.get(tokenId);
  if (!atual || agora > atual.ate) {
    atual = { ate: agora + JANELA_MS, usos: 0 };
    contadores.set(tokenId, atual);
  }
  atual.usos += 1;
  return {
    ok: atual.usos <= TETO_PADRAO,
    restante: Math.max(0, TETO_PADRAO - atual.usos),
    resetEm: atual.ate,
  };
}

// ── Idempotency ───────────────────────────────────────────────────────────
// A duplicate send is the costly mistake of this API: a blind retry puts the same message
// twice in a client's chat. With Idempotency-Key, the second call
// returns the response of the first instead of sending again.
const TTL_IDEMPOTENCIA_MS = 24 * 60 * 60_000;
const respostasIdempotentes = new Map<string, { emMs: number; corpo: unknown; status: number }>();
// Requests whose key is still in flight. A second concurrent call
// (double click, retry on timeout) waits for this promise and replicates the response.
const emAndamento = new Map<string, Promise<void>>();
// Limit on waiting for an in-flight execution. If it does not finish, the request
// runs on its own (as before this queue), instead of getting stuck.
const ESPERA_IDEMPOTENCIA_MS = 30_000;

function limparIdempotencia(agora: number): void {
  for (const [k, v] of respostasIdempotentes) {
    if (agora - v.emMs > TTL_IDEMPOTENCIA_MS) respostasIdempotentes.delete(k);
  }
}

// ── CORS ──────────────────────────────────────────────────────────────────────
// Off by default. It only makes sense when the consumer is a pure front end calling
// straight from the browser; with a backend of its own in the middle, CORS does not enter the picture.
function origensPermitidas(): string[] {
  return (process.env.WAC_API_CORS_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function aplicarCors(req: Request, res: NextResponse): NextResponse {
  const origem = req.headers.get("origin");
  if (!origem) return res;
  const permitidas = origensPermitidas();
  if (!permitidas.includes(origem) && !permitidas.includes("*")) return res;
  res.headers.set("access-control-allow-origin", origem);
  res.headers.set("vary", "origin");
  res.headers.set("access-control-allow-methods", "GET,POST,PATCH,PUT,DELETE,OPTIONS");
  res.headers.set("access-control-allow-headers", "authorization,content-type,idempotency-key");
  res.headers.set("access-control-max-age", "86400");
  return res;
}

// ── Respostas ─────────────────────────────────────────────────────────────────

export type CodigoErro =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "invalid_request"
  | "rate_limited"
  | "conflict"
  | "internal";

const STATUS_DE: Record<CodigoErro, number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  invalid_request: 400,
  rate_limited: 429,
  conflict: 409,
  internal: 500,
};

export class ErroApi extends Error {
  constructor(
    readonly codigo: CodigoErro,
    message: string,
    readonly detalhes?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export function respostaErro(codigo: CodigoErro, message: string, detalhes?: unknown) {
  return NextResponse.json(
    { error: { code: codigo, message, ...(detalhes ? { details: detalhes } : {}) } },
    { status: STATUS_DE[codigo] },
  );
}

/** Success envelope. A list always in `data`; pagination in `page`. */
export function respostaOk(
  data: unknown,
  extra?: { page?: { next: string | null; hasMore: boolean } },
) {
  return NextResponse.json({ data, ...(extra?.page ? { page: extra.page } : {}) });
}

// ── Wrapper ───────────────────────────────────────────────────────────────────

export interface Contexto {
  req: Request;
  token: TokenRegistrado;
  /** Idempotency key of the request, when sent. */
  chaveIdempotencia: string | null;
}

/**
 * Wraps a handler with authentication, scope, rate limit, CORS and
 * error handling. Handlers only deal with the business rule.
 */
export function rota(
  escopoExigido: Escopo,
  handler: (ctx: Contexto) => Promise<NextResponse>,
) {
  return async (req: Request): Promise<NextResponse> => {
    try {
      const token = await autenticar(req);
      if (!token) {
        return aplicarCors(req, respostaErro("unauthorized", "token ausente ou inválido"));
      }
      if (!token.escopos.includes(escopoExigido)) {
        return aplicarCors(
          req,
          respostaErro("forbidden", `este token não tem escopo "${escopoExigido}"`),
        );
      }
      const limite = dentroDoLimite(token.id);
      if (!limite.ok) {
        const res = respostaErro("rate_limited", "limite de requisições excedido");
        res.headers.set("retry-after", String(Math.ceil((limite.resetEm - Date.now()) / 1000)));
        return aplicarCors(req, res);
      }

      const chave = req.headers.get("idempotency-key");
      const chaveIdem = chave && escopoExigido === "write" ? `${token.id}:${chave}` : null;
      let concluir: () => void = () => {};
      // Only the request that owns the in-flight key removes it when it finishes. One that
      // gave up waiting (timeout) runs without being the owner.
      let dona = false;
      if (chaveIdem) {
        limparIdempotencia(Date.now());
        // Waits for the in-flight execution with the same key. If it finishes without a
        // cached response (error or status >= 400), this request runs.
        // With no await between the get and the set below, only one ends up as the owner.
        while (true) {
          const anterior = respostasIdempotentes.get(chaveIdem);
          if (anterior) {
            const res = NextResponse.json(anterior.corpo, { status: anterior.status });
            res.headers.set("idempotent-replay", "true");
            return aplicarCors(req, res);
          }
          const voo = emAndamento.get(chaveIdem);
          if (!voo) break;
          let timer: ReturnType<typeof setTimeout> | undefined;
          const expirou = await Promise.race([
            voo.then(() => false),
            new Promise<boolean>((r) => {
              timer = setTimeout(() => r(true), ESPERA_IDEMPOTENCIA_MS);
            }),
          ]).finally(() => clearTimeout(timer));
          if (expirou) break;
        }
        if (!emAndamento.has(chaveIdem)) {
          dona = true;
          emAndamento.set(
            chaveIdem,
            new Promise<void>((r) => {
              concluir = r;
            }),
          );
        }
      }

      let res: NextResponse;
      try {
        res = await handler({ req, token, chaveIdempotencia: chave });

        if (chaveIdem && res.status < 400) {
          const corpo = await res.clone().json().catch(() => null);
          respostasIdempotentes.set(chaveIdem, {
            emMs: Date.now(),
            corpo,
            status: res.status,
          });
        }
      } finally {
        if (dona) {
          emAndamento.delete(chaveIdem as string);
          concluir();
        }
      }
      res.headers.set("x-ratelimit-remaining", String(limite.restante));
      return aplicarCors(req, res);
    } catch (e) {
      if (e instanceof ErroAntiFlood) {
        return aplicarCors(req, respostaErro("rate_limited", e.message, { anti_flood: e.feedback }));
      }
      if (e instanceof ErroApi) {
        return aplicarCors(req, respostaErro(e.codigo, e.message, e.detalhes));
      }
      const message = e instanceof Error ? e.message : "erro inesperado";
      return aplicarCors(req, respostaErro("internal", message));
    }
  };
}

/** Answers the browser preflight. Without configured CORS, it becomes a 204 with no headers. */
export function preflight(req: Request): NextResponse {
  return aplicarCors(req, new NextResponse(null, { status: 204 }));
}

/** Validates a chat slug — the same format accepted by the panel routes. */
export function slugValido(slug: string): boolean {
  return /^[A-Za-z0-9._-]{1,120}$/.test(slug);
}

/**
 * Resolves a chat's slug to the jid used to send. A group comes from
 * groups.config (stable slug per jid); a DM is derived from the slug itself.
 */
export async function jidDoSlug(slug: string): Promise<string | null> {
  const dm = /^dm-(\d+)$/.exec(slug);
  if (dm?.[1]) return `${dm[1]}@s.whatsapp.net`;
  const { readGroupsConfig } = await import("@/lib/config");
  const { slugify } = await import("@/lib/slug");
  const config = await readGroupsConfig().catch(() => []);
  const achado = config.find((g) => (g.slug ?? slugify(g.name)) === slug);
  return achado?.id ?? null;
}

export async function corpoJson<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new ErroApi("invalid_request", "corpo não é JSON válido");
  }
}
