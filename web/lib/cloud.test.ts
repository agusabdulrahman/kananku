import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.resetModules(); // cloud.ts reads env at call time; re-import clean
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('mcpRemote', () => {
  it('false when the flag is not set (even with cloud configured)', async () => {
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    const { mcpRemote } = await import('./cloud');
    expect(mcpRemote()).toBe(false);
  });
  it('false when flag=1 but no WAC_CLOUD_URL (belt and braces)', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', '');
    const { mcpRemote } = await import('./cloud');
    expect(mcpRemote()).toBe(false);
  });
  it('true when flag=1 AND cloud configured', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    const { mcpRemote } = await import('./cloud');
    expect(mcpRemote()).toBe(true);
  });
  it('false when the flag has another value', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', 'true');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    const { mcpRemote } = await import('./cloud');
    expect(mcpRemote()).toBe(false);
  });
});

describe('cloudPost', () => {
  it('POST with Basic Auth, JSON body and timeout', async () => {
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'u');
    vi.stubEnv('WAC_CLOUD_PASS', 'p');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const { cloudPost } = await import('./cloud');
    await cloudPost('/api/send', { jid: 'x@g.us', text: 'oi' });
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://nuvem.exemplo/api/send',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: `Basic ${Buffer.from('u:p').toString('base64')}`,
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({ jid: 'x@g.us', text: 'oi' }),
        signal: expect.any(AbortSignal),
      }),
    );
  });
  it('throws on non-2xx HTTP', async () => {
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('erro', { status: 500 }));
    const { cloudPost } = await import('./cloud');
    await expect(cloudPost('/api/send', {})).rejects.toThrow(/500/);
  });
  it('propagates the route\'s real error message (body {error})', async () => {
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'file not found: x.jpg' }), { status: 400 }),
    );
    const { cloudPost } = await import('./cloud');
    await expect(cloudPost('/api/send-media-json', {})).rejects.toThrow(/file not found: x\.jpg/);
  });
});

describe('cloudPostForm', () => {
  it('POST multipart with Basic Auth and WITHOUT a manual Content-Type (fetch sets the boundary)', async () => {
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'u');
    vi.stubEnv('WAC_CLOUD_PASS', 'p');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const { cloudPostForm } = await import('./cloud');
    const form = new FormData();
    form.set('jid', 'x@g.us');
    await cloudPostForm('/api/send-media-json', form);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('https://nuvem.exemplo/api/send-media-json');
    expect((init as RequestInit).method).toBe('POST');
    expect((init as RequestInit).body).toBe(form);
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Basic ${Buffer.from('u:p').toString('base64')}`);
    expect(headers['Content-Type']).toBeUndefined();
  });
  it('propagates the real error message', async () => {
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'invalid kind' }), { status: 400 }),
    );
    const { cloudPostForm } = await import('./cloud');
    await expect(cloudPostForm('/api/send-media-json', new FormData())).rejects.toThrow(/invalid kind/);
  });
});

describe('cloudJson', () => {
  it('2xx without JSON (HTML page) becomes a friendly error, without the raw SyntaxError', async () => {
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('<!doctype html><html></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      }),
    );
    const { cloudJson } = await import('./cloud');
    await expect(cloudJson('/api/x')).rejects.toThrow(
      /WAC_CLOUD_URL does not look like a kananku panel \(got text\/html\)/,
    );
  });
  it('does a GET and parses JSON', async () => {
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify([{ a: 1 }]), { status: 200 }),
    );
    const { cloudJson } = await import('./cloud');
    expect(await cloudJson('/api/x')).toEqual([{ a: 1 }]);
  });
});

describe('cloudFetch — friendly messages per status', () => {
  it('401 becomes "login refused" pointing at WAC_CLOUD_USER/PASS, without leaking the password', async () => {
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'operador');
    vi.stubEnv('WAC_CLOUD_PASS', 'segredo-xyz');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('no', { status: 401 }));
    const { cloudFetch } = await import('./cloud');
    const erro = await cloudFetch('/api/groups/summary').catch((e: Error) => e);
    expect((erro as Error).message).toMatch(/login recusado pelo painel, confira WAC_CLOUD_USER e WAC_CLOUD_PASS/);
    expect((erro as Error).message).toMatch(/HTTP 401/);
    expect((erro as Error).message).not.toContain('segredo-xyz');
    expect((erro as Error).message).not.toContain('operador');
  });
  it('403 gets the same login refused message', async () => {
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('no', { status: 403 }));
    const { cloudFetch } = await import('./cloud');
    await expect(cloudFetch('/api/groups/summary')).rejects.toThrow(
      /HTTP 403: login recusado pelo painel/,
    );
  });
  it('404 on /api/* suggests checking WAC_CLOUD_URL and the panel version', async () => {
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('nope', { status: 404 }));
    const { cloudFetch } = await import('./cloud');
    await expect(cloudFetch('/api/groups/summary')).rejects.toThrow(
      /HTTP 404: route not found, check WAC_CLOUD_URL and the panel version/,
    );
  });
  it('404 outside /api/ keeps the raw message, without the hint', async () => {
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('nope', { status: 404 }));
    const { cloudFetch } = await import('./cloud');
    const erro = (await cloudFetch('/midia/x.jpg').catch((e: Error) => e)) as Error;
    expect(erro.message).toBe('cloud /midia/x.jpg -> HTTP 404');
  });
  it('500 keeps the raw message (no login or route hint)', async () => {
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('boom', { status: 500 }));
    const { cloudFetch } = await import('./cloud');
    const erro = (await cloudFetch('/api/x').catch((e: Error) => e)) as Error;
    expect(erro.message).toBe('cloud /api/x -> HTTP 500');
  });
});

describe('cloudPost — cancelamento', () => {
  it('forwards the caller\'s signal: fetch receives an already-aborted signal when the caller aborted', async () => {
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const { cloudPost } = await import('./cloud');
    await cloudPost('/api/send', {}, { signal: AbortSignal.abort() });
    const init = fetchSpy.mock.calls[0]?.[1] as { signal: AbortSignal };
    expect(init.signal.aborted).toBe(true);
  });

  it('with no outside signal, fetch still has the timeout (signal not aborted)', async () => {
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const { cloudPost } = await import('./cloud');
    await cloudPost('/api/send', {});
    const init = fetchSpy.mock.calls[0]?.[1] as { signal: AbortSignal };
    expect(init.signal.aborted).toBe(false);
  });

  it('cloudPostForm also forwards the signal', async () => {
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const { cloudPostForm } = await import('./cloud');
    await cloudPostForm('/api/send-media-json', new FormData(), { signal: AbortSignal.abort() });
    const init = fetchSpy.mock.calls[0]?.[1] as { signal: AbortSignal };
    expect(init.signal.aborted).toBe(true);
  });
});
