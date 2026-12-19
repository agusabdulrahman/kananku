import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseFiltro } from './sse-filtro';
import { abrirStreamEventos, type StreamHandle, type StreamOpts } from './sse-stream';

let dir: string;
const handles: StreamHandle[] = [];

const linha = (o: object) => `${JSON.stringify(o)}\n`;
const evento = (over: object) => ({
  id: 'X',
  fromMe: false,
  sender: '5511999999999@s.whatsapp.net',
  senderName: 'Carlos',
  type: 'text',
  text: 'oi',
  ...over,
});

function abrir(over: Partial<StreamOpts> = {}) {
  const frames: string[] = [];
  const h = abrirStreamEventos(
    {
      dataDir: dir,
      slugs: ['a'],
      cursor: new Map(),
      filtro: parseFiltro(new URLSearchParams()),
      papelDe: () => 'client',
      pollMs: 30,
      heartbeatMs: 60_000,
      ...over,
    },
    (f) => frames.push(f),
  );
  handles.push(h);
  return { frames, h };
}

const dados = (frames: string[]) =>
  frames
    .filter((f) => f.startsWith('id:'))
    .map((f) => {
      const [idLine, dataLine] = f.split('\n');
      return {
        id: (idLine ?? '').slice(4),
        data: JSON.parse((dataLine ?? '').slice(6)) as Record<string, unknown>,
      };
    });

async function espera(cond: () => boolean, ms = 2000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timeout esperando evento');
    await new Promise((r) => setTimeout(r, 10));
  }
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sse-stream-'));
  await mkdir(join(dir, 'a'));
  await mkdir(join(dir, 'b'));
  await writeFile(join(dir, 'a', 'messages.jsonl'), linha(evento({ id: 'antiga' })));
  await writeFile(join(dir, 'b', 'messages.jsonl'), '');
});

afterEach(async () => {
  for (const h of handles.splice(0)) h.close();
  await rm(dir, { recursive: true, force: true });
});

describe('abrirStreamEventos', () => {
  it('without a cursor starts from the end: only what arrives afterwards, with slug injected and id = cursor', async () => {
    const { frames, h } = abrir();
    await h.drainAll();
    await appendFile(join(dir, 'a', 'messages.jsonl'), linha(evento({ id: 'nova' })));
    await espera(() => dados(frames).length === 1);
    const [e] = dados(frames);
    expect(e?.data.id).toBe('nova');
    expect(e?.data.slug).toBe('a');
    expect(e?.id).toMatch(/^a=\d+$/);
  });

  it('with a cursor resumes from the gap (replay only of what was missing)', async () => {
    const primeira = Buffer.byteLength(linha(evento({ id: 'antiga' })));
    await appendFile(join(dir, 'a', 'messages.jsonl'), linha(evento({ id: 'perdida' })));
    const { frames, h } = abrir({ cursor: new Map([['a', primeira]]) });
    await h.drainAll();
    expect(dados(frames).map((e) => e.data.id)).toEqual(['perdida']);
  });

  it('cursor beyond the file (rewrite) starts from the end without replay', async () => {
    const { frames, h } = abrir({ cursor: new Map([['a', 999_999]]) });
    await h.drainAll();
    expect(dados(frames)).toEqual([]);
  });

  it('replay limited to the last N lines warns how many it skipped', async () => {
    for (let i = 0; i < 5; i++) {
      await appendFile(join(dir, 'a', 'messages.jsonl'), linha(evento({ id: `m${i}` })));
    }
    const { frames, h } = abrir({ cursor: new Map([['a', 0]]), maxReplay: 2 });
    await h.drainAll();
    expect(dados(frames).map((e) => e.data.id)).toEqual(['m3', 'm4']);
    expect(frames.some((f) => f.startsWith(': replay truncado slug=a ignoradas=4'))).toBe(true);
  });

  it('several conversations on one connection; the id carries each one\'s offset', async () => {
    const { frames, h } = abrir({ slugs: ['a', 'b'] });
    await h.drainAll();
    await appendFile(join(dir, 'b', 'messages.jsonl'), linha(evento({ id: 'de-b' })));
    await espera(() => dados(frames).length === 1);
    expect(dados(frames)[0]?.data.slug).toBe('b');
    expect(dados(frames)[0]?.id).toMatch(/^a=\d+;b=\d+$/);
  });

  it('ocultar=coletor filter holds back the echo of the own send and lets the manual reply through', async () => {
    const { frames, h } = abrir({ filtro: parseFiltro(new URLSearchParams('ocultar=coletor')) });
    await h.drainAll();
    await appendFile(
      join(dir, 'a', 'messages.jsonl'),
      linha(evento({ id: 'mcp', fromMe: true, origem: 'coletor' })) +
        linha(evento({ id: 'manual', fromMe: true, origem: 'celular' })),
    );
    await espera(() => dados(frames).length === 1);
    expect(dados(frames)[0]?.data.id).toBe('manual');
  });

  it('a line that is not JSON is discarded without bringing down the stream', async () => {
    const { frames, h } = abrir();
    await h.drainAll();
    await appendFile(join(dir, 'a', 'messages.jsonl'), `lixo\n${linha(evento({ id: 'ok' }))}`);
    await espera(() => dados(frames).length === 1);
    expect(dados(frames)[0]?.data.id).toBe('ok');
  });

  it('announces the connection and sends a ping on the heartbeat', async () => {
    const { frames, h } = abrir({ heartbeatMs: 20 });
    await h.drainAll();
    expect(frames[0]).toBe(': conectado slugs=a\n\n');
    await espera(() => frames.includes(': ping\n\n'));
  });

  it('deliveries: emits event: entrega (no id) only for .entregas.jsonl lines with the stream\'s slug', async () => {
    const { frames, h } = abrir({ slugs: ['chat-a'], entregas: true });
    await h.drainAll();
    await appendFile(
      join(dir, '.entregas.jsonl'),
      linha({ ts: 't', ticket: 'x', slug: 'chat-a', estado: 'interrompido', motivo: 'mensagem_nova', enviados: 1, total: 3 }) +
        linha({ ts: 't', ticket: 'y', slug: 'outro', estado: 'entregue' }),
    );
    await espera(() => frames.some((f) => f.startsWith('event: entrega')));
    const entregas = frames.filter((f) => f.startsWith('event: entrega'));
    expect(entregas).toHaveLength(1);
    expect(entregas[0]).not.toContain('id:');
    expect(entregas[0]).toContain('"ticket":"x"');
  });
});
