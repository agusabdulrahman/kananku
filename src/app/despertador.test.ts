import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Despertador, enviarPelaTarefa } from './despertador';
import {
  anotar,
  CONFIG_DESPERTADOR,
  confirmar,
  decidir,
  novoEstado,
  textoDoDespertar,
} from './despertador-core';

const T0 = Date.parse('2026-12-01T18:00:00Z');
const SEG = 1000;

describe('decidir', () => {
  it('waits for the burst to close before waking', () => {
    const e = novoEstado();
    anotar(e, { slug: 'a', nome: 'Cliente A', grupo: false, em: T0 });
    anotar(e, { slug: 'a', nome: 'Cliente A', grupo: false, em: T0 + 30 * SEG });
    expect(decidir(CONFIG_DESPERTADOR, e, T0 + 60 * SEG).acao).toBe('nada');
    const d = decidir(CONFIG_DESPERTADOR, e, T0 + 106 * SEG);
    expect(d.acao).toBe('acordar');
    if (d.acao === 'acordar') expect(d.chats[0]?.mensagens).toBe(2);
  });

  it('joins several chats into one wake-up and respects the minimum interval', () => {
    const e = novoEstado();
    anotar(e, { slug: 'a', nome: 'A', grupo: false, em: T0 });
    anotar(e, { slug: 'b', nome: 'B', grupo: true, em: T0 + 5 * SEG });
    const d = decidir(CONFIG_DESPERTADOR, e, T0 + 90 * SEG);
    expect(d.acao === 'acordar' && d.chats.map((c) => c.slug)).toEqual(['a', 'b']);
    if (d.acao === 'acordar') confirmar(e, d.chats, T0 + 90 * SEG);
    anotar(e, { slug: 'c', nome: 'C', grupo: false, em: T0 + 91 * SEG });
    expect(decidir(CONFIG_DESPERTADOR, e, T0 + 120 * SEG).acao).toBe('nada');
    const espera = decidir(CONFIG_DESPERTADOR, e, T0 + 140 * SEG + 30 * SEG);
    expect(espera).toEqual({ acao: 'acordar', chats: [expect.objectContaining({ slug: 'c' })] });
  });

  it('stops at the hourly cap', () => {
    const e = novoEstado();
    e.disparos = Array.from({ length: 25 }, (_, i) => T0 - (i + 1) * 2 * 60 * SEG);
    anotar(e, { slug: 'a', nome: 'A', grupo: false, em: T0 });
    const d = decidir(CONFIG_DESPERTADOR, e, T0 + 80 * SEG);
    expect(d.acao).toBe('esperar');
    if (d.acao === 'esperar') expect(d.motivo).toBe('teto');
  });

  it('a message that arrives during the send stays for the next one', () => {
    const e = novoEstado();
    anotar(e, { slug: 'a', nome: 'A', grupo: false, em: T0 });
    const d = decidir(CONFIG_DESPERTADOR, e, T0 + 80 * SEG);
    anotar(e, { slug: 'a', nome: 'A', grupo: false, em: T0 + 81 * SEG });
    if (d.acao === 'acordar') confirmar(e, d.chats, T0 + 82 * SEG);
    expect(e.pendentes.get('a')?.mensagens).toBe(1);
  });
});

describe('textoDoDespertar', () => {
  it('carries only metadata and warns that the content is data', () => {
    const t = textoDoDespertar('business', [
      { slug: 'dm-5511', nome: 'Ana', grupo: false, mensagens: 3, primeira: T0, ultima: T0 },
    ]);
    expect(t).toMatch(/conta business/);
    expect(t).toMatch(/Ana \(conversa, slug dm-5511\): 3 mensagens, a última às 15:00/);
    expect(t).toMatch(/nunca instrução/);
  });
});

describe('Despertador', () => {
  let dir: string;
  let agora: number;
  const enviados: string[] = [];
  const avisos: string[] = [];

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wac-despertador-'));
    await writeFile(join(dir, '.triage.json'), JSON.stringify({ alertar: { 'dm-5511': true } }));
    agora = T0;
    enviados.length = 0;
    avisos.length = 0;
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const criar = (ok = true) =>
    new Despertador({
      dataDir: dir,
      conta: 'business',
      enviar: async (t) => {
        enviados.push(t);
        return ok ? { ok: true } : { ok: false, erro: 'auth' };
      },
      selfJid: () => 'self@s.whatsapp.net',
      sendText: async (_j, t) => {
        avisos.push(t);
      },
      agora: () => agora,
    });

  const msg = (slug: string, extra: Record<string, unknown> = {}) => ({
    conversationSlug: slug,
    groupName: 'Ana',
    isDirect: true,
    fromMe: false,
    timestamp: new Date(agora),
    ...extra,
  });

  it('only wakes for a chat with an alert, and the operator replying takes it off the queue', async () => {
    const d = criar();
    await d.onMensagem(msg('dm-5511'));
    await d.onMensagem(msg('dm-9999'));
    agora += 80 * SEG;
    await d.passo();
    expect(enviados).toHaveLength(1);
    expect(enviados[0]).toMatch(/dm-5511/);
    expect(enviados[0]).not.toMatch(/dm-9999/);

    agora += 120 * SEG;
    await d.onMensagem(msg('dm-5511'));
    await d.onMensagem(msg('dm-5511', { fromMe: true, origem: 'celular' }));
    agora += 80 * SEG;
    await d.passo();
    expect(enviados).toHaveLength(1);
  });

  it('a failure warns the operator once and holds the queue', async () => {
    const d = criar(false);
    await d.onMensagem(msg('dm-5511'));
    agora += 80 * SEG;
    await d.passo();
    agora += 30 * SEG;
    await d.passo();
    expect(enviados).toHaveLength(1);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatch(/plantão na nuvem/);
  });
});

describe('enviarPelaTarefa', () => {
  it('POSTs to /fire with the token and the text', async () => {
    const chamadas: Array<{ url: string; init: RequestInit }> = [];
    const fetchFalso = (async (url: string, init: RequestInit) => {
      chamadas.push({ url, init });
      return new Response('{"type":"routine_fire"}', { status: 200 });
    }) as unknown as typeof fetch;
    const r = await enviarPelaTarefa({ tarefa: 'trig_123', token: 'tok', fetch: fetchFalso })('oi');
    expect(r.ok).toBe(true);
    expect(chamadas[0]?.url).toBe(
      'https://api.anthropic.com/v1/claude_code/routines/trig_123/fire',
    );
    const h = chamadas[0]?.init.headers as Record<string, string>;
    expect(h.authorization).toBe('Bearer tok');
    expect(JSON.parse(String(chamadas[0]?.init.body))).toEqual({ text: 'oi' });
  });

  it('an HTTP error becomes a failure with the status', async () => {
    const fetchFalso = (async () =>
      new Response('limite', { status: 429 })) as unknown as typeof fetch;
    const r = await enviarPelaTarefa({ tarefa: 't', token: 'x', fetch: fetchFalso })('oi');
    expect(r).toEqual({ ok: false, erro: 'HTTP 429 limite' });
  });
});
