import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

beforeEach(() => {
  vi.resetModules();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('LOCAL mode (no flag) — delegates to the lib, does not touch the network', () => {
  it('dsGroupMessages does not call fetch and returns what the local lib returns', async () => {
    vi.stubEnv('WAC_CLOUD_URL', '');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    vi.doMock('./data', () => ({
      readGroupMessages: vi.fn(async () => [{ id: 'm1' }]),
      listGroups: vi.fn(async () => []),
    }));
    const { dsGroupMessages } = await import('./data-source');
    expect(await dsGroupMessages('g')).toEqual([{ id: 'm1' }]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

it.each(['0', '1'])('preserves the anti-flood review with WAC_MCP_REMOTE=%s', async (modo) => {
  vi.stubEnv('WAC_MCP_REMOTE', modo);
  vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
  const feedback = {
    regra: 'bloqueado',
    requer_revisao: true,
    liberar: { tool: 'liberar_anti_flood', args: { grupo: 'x@g.us' } },
  };
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({ error: 'bloqueado', anti_flood: feedback }, { status: 429 }),
  );
  const { dsSend, dsSendMedia } = await import('./data-source');
  await expect(dsSend('x@g.us', 'oi')).rejects.toMatchObject({ feedback });
  await expect(dsSendMedia({ jid: 'x@g.us', kind: 'image', path: '/nao/existe/foto.jpg' }))
    .rejects.toMatchObject({ feedback });
});

describe('modo REMOTO (flag=1) — busca via HTTP', () => {
  beforeEach(() => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'u');
    vi.stubEnv('WAC_CLOUD_PASS', 'p');
  });

  it('dsGroupMessages calls /api/messages with all=1 (whole history, same as local mode)', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify([{ id: 'r1' }]), { status: 200 }));
    const { dsGroupMessages } = await import('./data-source');
    expect(await dsGroupMessages('meu-grupo')).toEqual([{ id: 'r1' }]);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://nuvem.exemplo/api/messages?slug=meu-grupo&all=1',
      expect.objectContaining({ headers: expect.any(Object) }),
    );
  });

  it('dsContacts rehydrates the Maps/Sets from /api/contacts/raw', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          names: [['123', 'Fulano']],
          ownIds: ['999'],
          teamIds: ['123'],
          phones: [['123', '5511999']],
          lids: ['abc'],
          hasSidecar: true,
        }),
        { status: 200 },
      ),
    );
    const { dsContacts } = await import('./data-source');
    const c = await dsContacts();
    expect(c.names.get('123')).toBe('Fulano');
    expect(c.ownIds.has('999')).toBe(true);
    expect(c.teamIds.has('123')).toBe(true);
    expect(c.phones.get('123')).toBe('5511999');
    expect(c.lids.has('abc')).toBe(true);
    expect(c.hasSidecar).toBe(true);
  });

  it('dsTriage busca /api/triage', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ autonomo: { g: true } }), { status: 200 }),
    );
    const { dsTriage } = await import('./data-source');
    expect((await dsTriage()).autonomo).toEqual({ g: true });
  });

  it('dsSetAutonomo faz POST /api/triage {action:autonomo}', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const { dsSetAutonomo } = await import('./data-source');
    await dsSetAutonomo('meu-grupo', true);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://nuvem.exemplo/api/triage',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ action: 'autonomo', slug: 'meu-grupo', value: true }),
      }),
    );
  });

  it('dsSetTypos POSTa action typos no /api/triage', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const { dsSetTypos } = await import('./data-source');
    await dsSetTypos('meu-grupo', true);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://nuvem.exemplo/api/triage',
      expect.objectContaining({ body: JSON.stringify({ action: 'typos', slug: 'meu-grupo', value: true }) }),
    );
  });

  it('dsSend faz POST /api/send', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const { dsSend } = await import('./data-source');
    await dsSend('x@g.us', 'oi');
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://nuvem.exemplo/api/send',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ jid: 'x@g.us', text: 'oi' }) }),
    );
  });

  it('dsEditarPerfil faz POST /api/profile', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const { dsEditarPerfil } = await import('./data-source');
    await dsEditarPerfil({ status: 'fora do expediente' });
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://nuvem.exemplo/api/profile',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ status: 'fora do expediente' }) }),
    );
  });

  it('dsSend repassa humano/slug/typos no body do /api/send', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const { dsSend } = await import('./data-source');
    await dsSend('120363000000000001@g.us', 'oi', { humano: true, slug: 'meu-grupo', typos: false });
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://nuvem.exemplo/api/send',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ jid: '120363000000000001@g.us', text: 'oi', humano: true, slug: 'meu-grupo', typos: false }),
      }),
    );
  });

  it('dsEditMessage chama /api/edit-message', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const { dsEditMessage } = await import('./data-source');
    await dsEditMessage('120363000000000001@g.us', 'ABC123', 'texto corrigido');
    expect(fetchSpy).toHaveBeenCalledWith('https://nuvem.exemplo/api/edit-message', expect.anything());
  });

  it('dsReact chama /api/react', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const { dsReact } = await import('./data-source');
    await dsReact('120363000000000001@g.us', 'ABC123', '👍');
    expect(fetchSpy).toHaveBeenCalledWith('https://nuvem.exemplo/api/react', expect.anything());
  });

  it('remote dsSendMedia uploads the local file\'s BYTES via multipart (not the path)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wac-send-'));
    const file = join(dir, 'foto.jpg');
    const bytes = Buffer.from('conteudo-binario-fake-da-imagem');
    await writeFile(file, bytes);
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const { dsSendMedia } = await import('./data-source');
    await dsSendMedia({ jid: 'x@g.us', kind: 'image', path: file, caption: 'oi', mimetype: 'image/jpeg', fileName: 'foto.jpg' });
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('https://nuvem.exemplo/api/send-media-json');
    const form = (init as RequestInit).body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('jid')).toBe('x@g.us');
    expect(form.get('kind')).toBe('image');
    expect(form.get('caption')).toBe('oi');
    expect(form.get('mimetype')).toBe('image/jpeg');
    const fileField = form.get('file');
    expect(fileField).toBeInstanceOf(Blob);
    expect(Buffer.from(await (fileField as Blob).arrayBuffer())).toEqual(bytes);
  });

  it('remote dsSendMedia forwards the path (JSON) when the file does not exist on the local disk', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const { dsSendMedia } = await import('./data-source');
    await dsSendMedia({ jid: 'x@g.us', kind: 'image', path: '/nao/existe/aqui.jpg' });
    const body = JSON.parse((fetchSpy.mock.calls[0]![1] as RequestInit).body as string);
    expect(body.path).toBe('/nao/existe/aqui.jpg');
    expect(body.dataBase64).toBeUndefined();
  });

  it('relative mediaPath not downloaded: caminhoEnvioMidia returns relative and remote dsSendMedia posts it that way', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const { caminhoEnvioMidia, dsSendMedia } = await import('./data-source');
    const rel = 'grupo-a/image/nao-baixado.jpg';
    const path = caminhoEnvioMidia(rel, (r) => join('/dados', r), () => false);
    expect(path).toBe(rel);
    await dsSendMedia({ jid: 'x@g.us', kind: 'image', path });
    const body = JSON.parse((fetchSpy.mock.calls[0]![1] as RequestInit).body as string);
    expect(body.path).toBe(rel);
    expect(body.dataBase64).toBeUndefined();
  });

  it('relative mediaPath downloaded locally (remote): caminhoEnvioMidia returns the local absolute', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    const { caminhoEnvioMidia } = await import('./data-source');
    const rel = 'grupo-a/image/baixado.jpg';
    expect(caminhoEnvioMidia(rel, (r) => join('/dados', r), () => true)).toBe(join('/dados', rel));
  });

  it('relative mediaPath in LOCAL mode: caminhoEnvioMidia keeps returning the absolute, without checking existence', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '0');
    vi.stubEnv('WAC_CLOUD_URL', '');
    const { caminhoEnvioMidia } = await import('./data-source');
    const rel = 'grupo-a/image/nao-baixado.jpg';
    expect(caminhoEnvioMidia(rel, (r) => join('/dados', r), () => false)).toBe(join('/dados', rel));
  });

  it('an absolute path (Windows, POSIX) does not go through resolveLocal; relative does', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '0');
    vi.stubEnv('WAC_CLOUD_URL', '');
    const { caminhoEnvioMidia } = await import('./data-source');
    const noDataDir = (r: string): string => {
      throw new Error(`Caminho fora de DATA_DIR bloqueado: ${r}`);
    };
    const winPath = 'C:\\Users\\me\\foto.png';
    expect(caminhoEnvioMidia(winPath, noDataDir, () => false)).toBe(winPath);
    const posixPath = '/home/me/foto.png';
    expect(caminhoEnvioMidia(posixPath, noDataDir, () => false)).toBe(posixPath);
    const uncPath = '\\\\servidor\\compartilhado\\foto.png';
    expect(() => caminhoEnvioMidia(uncPath, noDataDir, () => false)).toThrow('Caminho fora de DATA_DIR bloqueado');
    const rel = 'grupo-a/image/foto.png';
    expect(caminhoEnvioMidia(rel, (r) => join('/dados', r), () => false)).toBe(join('/dados', rel));
  });

  it('relative mediaPath outside DATA_DIR: resolveLocal throws before any send', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    const { caminhoEnvioMidia } = await import('./data-source');
    const resolve = (r: string) => {
      if (r.includes('..')) throw new Error('Caminho fora de DATA_DIR bloqueado');
      return join('/dados', r);
    };
    expect(() => caminhoEnvioMidia('../fora.jpg', resolve, () => false)).toThrow('fora de DATA_DIR');
  });
});

describe('LOCAL write — delegates to the lib, no network', () => {
  it('dsSetAutonomo calls setAutonomo and does not fetch', async () => {
    vi.stubEnv('WAC_CLOUD_URL', '');
    const setAutonomo = vi.fn(async () => {});
    vi.doMock('./triage', () => ({ setAutonomo }));
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { dsSetAutonomo } = await import('./data-source');
    await dsSetAutonomo('g', true);
    expect(setAutonomo).toHaveBeenCalledWith('g', true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('remote dsGroupsConfig — id has to be the real JID (the send-by-slug bug)', () => {
  beforeEach(() => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'u');
    vi.stubEnv('WAC_CLOUD_PASS', 'p');
  });

  it('returns entries with id = jid @g.us (responder uses id as the send destination)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify([
          { id: '120363000000000001@g.us', name: 'Teste', watch: true, tags: [] },
        ]),
        { status: 200 },
      ),
    );
    const { dsGroupsConfig } = await import('./data-source');
    const groups = await dsGroupsConfig();
    expect(groups[0].id).toBe('120363000000000001@g.us'); // jid, NUNCA o slug
    expect(groups[0].name).toBe('Teste');
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://nuvem.exemplo/api/groups',
      expect.objectContaining({ headers: expect.any(Object) }),
    );
  });
});

describe('send cancellation', () => {
  it('REMOTE: dsSend forwards the signal to fetch and returns cancelado/enviados from the route', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'u');
    vi.stubEnv('WAC_CLOUD_PASS', 'p');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify({ ok: true, cancelado: true, enviados: 1, baloes: 3 }), { status: 200 }),
      );
    const { dsSend } = await import('./data-source');
    const ac = new AbortController();
    const r = await dsSend('x@g.us', 'oi', { humano: true }, { signal: ac.signal });
    expect(r).toEqual({ cancelado: true, enviados: 1, baloes: 3 });
    const init = fetchSpy.mock.calls[0]?.[1] as { signal: AbortSignal };
    expect(init.signal).toBeInstanceOf(AbortSignal);
    ac.abort();
    expect(init.signal.aborted).toBe(true);
  });

  it('REMOTE: dsSend forwards duration, replacement (with the bubbles already sent) and discarded ones', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'u');
    vi.stubEnv('WAC_CLOUD_PASS', 'p');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          ticket: 'novo1',
          estado: 'agendado',
          previsao_s: 5,
          duracao_s: 42,
          substituiu: 'velho1',
          substituiu_enviados: 2,
          substituiu_baloes_enviados: ['bom dia', 'vi o vídeo'],
          descartados: ['bom dia'],
        }),
        { status: 202 },
      ),
    );
    const { dsSend } = await import('./data-source');
    const r = await dsSend('x@g.us', 'oi', { humano: true, baloes: ['bom dia', 'novo'] });
    expect(r).toMatchObject({
      ticket: 'novo1',
      duracao_s: 42,
      substituiu: 'velho1',
      substituiu_enviados: 2,
      substituiu_baloes_enviados: ['bom dia', 'vi o vídeo'],
      descartados: ['bom dia'],
    });
  });

  it('REMOTE: dsCancelarEnvio does POST /api/cancelar-envio {jid}', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'u');
    vi.stubEnv('WAC_CLOUD_PASS', 'p');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true, cancelado: true }), { status: 200 }));
    const { dsCancelarEnvio } = await import('./data-source');
    expect(await dsCancelarEnvio({ jid: 'x@g.us' })).toEqual({ cancelado: true });
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://nuvem.exemplo/api/cancelar-envio',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ jid: 'x@g.us' }) }),
    );
  });

  it('LOCAL: dsCancelarEnvio bate no control server', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '');
    vi.stubEnv('WAC_CLOUD_URL', '');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true, cancelado: false }), { status: 200 }));
    const { dsCancelarEnvio } = await import('./data-source');
    expect(await dsCancelarEnvio({ jid: 'x@g.us' })).toEqual({ cancelado: false });
    expect(String(fetchSpy.mock.calls[0]?.[0])).toMatch(/127\.0\.0\.1:\d+\/cancelar-envio$/);
  });
});

describe('explicit bubbles', () => {
  it('REMOTO: dsSend repassa baloes no body do /api/send', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'u');
    vi.stubEnv('WAC_CLOUD_PASS', 'p');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true, baloes: 2 }), { status: 200 }));
    const { dsSend } = await import('./data-source');
    await dsSend('x@g.us', 'a\n\nb', { humano: true, baloes: ['a', 'b'] });
    const init = fetchSpy.mock.calls[0]?.[1] as { body: string };
    expect(JSON.parse(init.body)).toMatchObject({ baloes: ['a', 'b'] });
  });
});

describe('ticket de entrega', () => {
  it('REMOTE: dsSend returns the 202\'s ticket and forwards urgencia/citar/aguardar', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'u');
    vi.stubEnv('WAC_CLOUD_PASS', 'p');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true, ticket: 'abc', previsao_s: 42, estado: 'agendado', regime: 'ativa' }), {
        status: 202,
      }),
    );
    const { dsSend } = await import('./data-source');
    const r = await dsSend('x@g.us', 'oi', { humano: true, urgencia: 'calma', citar: 'M1', decorrido_s: 3 });
    expect(r).toEqual({ cancelado: false, ticket: 'abc', previsao_s: 42, estado: 'agendado', regime: 'ativa' });
    const body = JSON.parse((fetchSpy.mock.calls[0]?.[1] as { body: string }).body) as Record<string, unknown>;
    expect(body).toMatchObject({ urgencia: 'calma', citar: 'M1', decorrido_s: 3 });
  });

  it('REMOTE: dsStatusEntrega queries /api/entregas by ticket; 404 becomes null', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'u');
    vi.stubEnv('WAC_CLOUD_PASS', 'p');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, entrega: { ticket: 'abc', estado: 'entregue' } }), { status: 200 }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'ticket not found' }), { status: 404 }));
    const { dsStatusEntrega } = await import('./data-source');
    expect(await dsStatusEntrega({ ticket: 'abc' })).toMatchObject({ ticket: 'abc', estado: 'entregue' });
    expect(String(fetchSpy.mock.calls[0]?.[0])).toBe('https://nuvem.exemplo/api/entregas?ticket=abc');
    expect(await dsStatusEntrega({ ticket: 'nope' })).toBeNull();
  });

  it('LOCAL: dsStatusEntrega por jid bate no control server', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '');
    vi.stubEnv('WAC_CLOUD_URL', '');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true, entrega: null }), { status: 200 }));
    const { dsStatusEntrega } = await import('./data-source');
    expect(await dsStatusEntrega({ jid: 'x@g.us' })).toBeNull();
    expect(String(fetchSpy.mock.calls[0]?.[0])).toMatch(/127\.0\.0\.1:\d+\/entregas\?jid=x%40g\.us$/);
  });
});

describe('calendar (cloud only)', () => {
  it('local mode refuses without touching the network', async () => {
    vi.stubEnv('WAC_CLOUD_URL', '');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { dsAgendaEventos } = await import('./data-source');
    await expect(dsAgendaEventos('2026-10-05', '2026-10-12')).rejects.toThrow('a agenda mora na nuvem');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  describe('modo remoto', () => {
    beforeEach(() => {
      vi.stubEnv('WAC_MCP_REMOTE', '1');
      vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
      vi.stubEnv('WAC_CLOUD_USER', 'u');
      vi.stubEnv('WAC_CLOUD_PASS', 'p');
    });

    it('events: GET with window and calendars in the query', async () => {
      const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json([{ id: 'c' }]));
      const { dsAgendaEventos } = await import('./data-source');
      expect(await dsAgendaEventos('2026-10-05', '2026-10-12', ['eu@exemplo.com'])).toEqual([{ id: 'c' }]);
      const [url, init] = f.mock.calls[0]!;
      expect(String(url)).toBe(
        'https://nuvem.exemplo/api/agenda/eventos?de=2026-10-05&ate=2026-10-12&agendas=eu%40exemplo.com',
      );
      expect(init?.method).toBe('GET');
    });

    it('delete: DELETE with an encoded calendar id', async () => {
      const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ ok: true }));
      const { dsAgendaApagar } = await import('./data-source');
      await dsAgendaApagar('pt.brazilian#holiday@group.v.calendar.google.com', 'e1');
      const [url, init] = f.mock.calls[0]!;
      expect(String(url)).toBe(
        'https://nuvem.exemplo/api/agenda/eventos?agenda=pt.brazilian%23holiday%40group.v.calendar.google.com&id=e1',
      );
      expect(init?.method).toBe('DELETE');
    });

    it('edit: PATCH with calendar and id in the body', async () => {
      const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ evento: { id: 'c' } }));
      const { dsAgendaEditar } = await import('./data-source');
      expect(await dsAgendaEditar('eu@exemplo.com', 'c', { titulo: 'Nova' })).toEqual({ id: 'c' });
      const init = f.mock.calls[0]![1]!;
      expect([init.method, JSON.parse(String(init.body))]).toEqual([
        'PATCH',
        { titulo: 'Nova', agenda: 'eu@exemplo.com', id: 'c' },
      ]);
    });

    it('disconnected arrives with the route\'s message', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        Response.json({ error: 'agenda desconectada, reconecte em /agenda', codigo: 'desconectado' }, { status: 409 }),
      );
      const { dsAgendaCriar } = await import('./data-source');
      await expect(dsAgendaCriar({ titulo: 'x', inicio: '2026-10-08T14:00' })).rejects.toThrow('reconecte em /agenda');
    });
  });
});
