// READ-ONLY access to the cloud instance (text sync + on-demand media).

import { erroAntiFlood } from './anti-flood-feedback';
import { contaAtiva } from './contas';

/** Cloud base (no trailing slash). Read AT CALL TIME, not at module load:
 * the MCP server loads the .env at boot, so this module may be imported
 * before the envs exist. Empty = cloud features off. */
export function cloudUrl(): string {
  return (contaAtiva()?.url ?? '').replace(/\/+$/, '');
}

export function cloudEnabled(): boolean {
  return cloudUrl().length > 0;
}

function authHeaders(): Record<string, string> {
  const conta = contaAtiva();
  const user = conta?.user;
  const pass = conta?.pass;
  if (!user || !pass) return {};
  return { Authorization: `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}` };
}

/** GET on a cloud path (e.g. "/api/sync/manifest"). Throws if !ok. 120s timeout
 * (Tailscale userspace is slow; the text goes gzipped, but on-demand media may be
 * larger). */
export async function cloudFetch(path: string): Promise<Response> {
  const base = cloudUrl();
  if (!base) throw new Error('WAC_CLOUD_URL não configurado');
  const res = await fetch(`${base}${path}`, {
    headers: authHeaders(),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(mensagemHttp(path, res.status));
  return res;
}

/** Friendly message for a cloud HTTP status. Never includes credentials. */
function mensagemHttp(path: string, status: number): string {
  const base = `nuvem ${path} -> HTTP ${status}`;
  if (status === 401 || status === 403) {
    return `${base}: login recusado pelo painel, confira WAC_CLOUD_USER e WAC_CLOUD_PASS`;
  }
  if (status === 404 && path.startsWith('/api/')) {
    return `${base}: rota não encontrada, confira WAC_CLOUD_URL e a versão do painel`;
  }
  return base;
}

/** Switch for the MCP remote mode. Only turns on if the flag is '1' AND the cloud is
 * configured (safety belt: remote without a URL would fall into an error). Read on the spot. */
export function mcpRemote(): boolean {
  return process.env.WAC_MCP_REMOTE === '1' && cloudEnabled();
}

/** GET autenticado + parse JSON. Reusa o cloudFetch (Basic Auth + timeout). */
export async function cloudJson<T>(path: string): Promise<T> {
  const res = await cloudFetch(path);
  const texto = await res.text();
  try {
    return JSON.parse(texto) as T;
  } catch {
    const tipo = res.headers.get('content-type')?.split(';')[0]?.trim() || 'sem content-type';
    throw new Error(
      `nuvem ${path}: WAC_CLOUD_URL não parece um painel kananku (veio ${tipo})`,
    );
  }
}

/** Builds the error of a non-2xx response including the route `{error}` body, when
 * there is one — otherwise only the status. Without this, the "HTTP 400" reaches the operator without the cause
 * (e.g. "arquivo não encontrado"). */
async function cloudHttpError(path: string, res: Response): Promise<Error> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  const detail = typeof body?.error === 'string' && body.error ? `: ${body.error}` : '';
  const message = `nuvem ${path} -> HTTP ${res.status}${detail}`;
  return erroAntiFlood(res.status, body, message) ?? new Error(message);
}

/** Authenticated POST with a JSON body. cloudFetch is GET-only, so we do the
 * fetch with the POST method here, reusing the same auth header and timeout.
 *
 * ASSUMPTION: it only throws on non-2xx HTTP — it does NOT inspect the body `ok`. Every
 * /api/* route this helper calls MUST map a logical failure to a non-2xx status (and
 * not return `200 {ok:false}`), otherwise the remote write would swallow the error
 * silently. The current routes (/api/send, /api/send-media-json, /api/profile,
 * /api/triage, /api/edit-message, /api/react) respect this. */
export interface CloudReqOpts {
  /** Signal of the caller (e.g. the MCP tool cancellation): aborts the call
   *  together with the timeout. It is what makes the agent Esc reach the collector. */
  signal?: AbortSignal;
}

/** Call timeout combined with the caller signal, if any. */
function sinalDaChamada(opts: CloudReqOpts): AbortSignal {
  const timeout = AbortSignal.timeout(120_000);
  return opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
}

/** A collector in the cloud (URL + Basic Auth). The active account (`contas.ts`) is the default destination;
 * whoever needs to talk to another collector (e.g. the personal one) builds its own and uses `cloudPostTo`. */
export interface CloudDestino {
  url: string;
  user?: string;
  pass?: string;
}

/** Destination of the active account (null if the cloud is off). */
export function cloudDestinoDoEnv(): CloudDestino | null {
  const url = cloudUrl();
  if (!url) return null;
  const conta = contaAtiva();
  return { url, user: conta?.user, pass: conta?.pass };
}

function authHeadersDe(destino: CloudDestino): Record<string, string> {
  if (!destino.user || !destino.pass) return {};
  return {
    Authorization: `Basic ${Buffer.from(`${destino.user}:${destino.pass}`).toString('base64')}`,
  };
}

/** `cloudPost` with an explicit destination (same auth/timeout/error assumption). */
export async function cloudPostTo(
  destino: CloudDestino,
  path: string,
  body: unknown,
  opts: CloudReqOpts = {},
): Promise<Response> {
  const base = destino.url.replace(/\/+$/, '');
  if (!base) throw new Error('destino da nuvem sem URL');
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { ...authHeadersDe(destino), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: sinalDaChamada(opts),
  });
  if (!res.ok) throw await cloudHttpError(path, res);
  return res;
}

export async function cloudPost(path: string, body: unknown, opts: CloudReqOpts = {}): Promise<Response> {
  const destino = cloudDestinoDoEnv();
  if (!destino) throw new Error('WAC_CLOUD_URL não configurado');
  return cloudPostTo(destino, path, body, opts);
}

/** Multipart POST (byte upload). Does NOT set Content-Type: fetch sets the
 * boundary by itself. Same auth/timeout/error assumption as cloudPost. Used to
 * upload a new file from the operator (image/video) without inflating into base64/JSON. */
export async function cloudPostForm(
  path: string,
  form: FormData,
  opts: CloudReqOpts = {},
): Promise<Response> {
  const base = cloudUrl();
  if (!base) throw new Error('WAC_CLOUD_URL não configurado');
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: authHeaders(),
    body: form,
    signal: sinalDaChamada(opts),
  });
  if (!res.ok) throw await cloudHttpError(path, res);
  return res;
}

/** Authenticated call with any method (the agenda uses PATCH and DELETE). Same
 *  auth, timeout and error assumption as cloudPost: throws on non-2xx HTTP with the
 *  route `{error}` in the message. */
export async function cloudRequest(
  metodo: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  opts: CloudReqOpts = {},
): Promise<Response> {
  const base = cloudUrl();
  if (!base) throw new Error('WAC_CLOUD_URL não configurado');
  const res = await fetch(`${base}${path}`, {
    method: metodo,
    headers: { ...authHeaders(), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: sinalDaChamada(opts),
  });
  if (!res.ok) throw await cloudHttpError(path, res);
  return res;
}
