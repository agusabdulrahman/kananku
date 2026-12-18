export interface PainelHttp {
  panelUrl: string;
  /** Omit both when the panel has no login (local dev). */
  user?: string | undefined;
  pass?: string | undefined;
  fetch?: typeof globalThis.fetch;
}

/**
 * POST JSON to a panel route (`{panelUrl}{path}`) with Basic auth when credentials exist (the same
 * ones the MCP uses). Throws on a non-2xx answer; the message carries the status and a short body.
 */
export function postarNoPainel<T>(p: PainelHttp, path: string, timeoutMs: number): (body: unknown) => Promise<T> {
  const f = p.fetch ?? globalThis.fetch;
  const url = `${p.panelUrl.replace(/\/+$/, '')}${path}`;
  const auth = p.user && p.pass ? `Basic ${Buffer.from(`${p.user}:${p.pass}`).toString('base64')}` : null;
  return async (body) => {
    const res = await f(url, {
      method: 'POST',
      headers: { ...(auth ? { authorization: auth } : {}), 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`panel ${res.status}: ${(await res.text().catch(() => '')).slice(0, 120)}`);
    return (await res.json()) as T;
  };
}
