import { describe, expect, it } from 'vitest';
import {
  epochDaMensagem,
  FreioPorChat,
  interpretarEventoMensagem,
  PREVIA_MAX_CHARS,
  previaDaMensagem,
} from './escritorio-notificacao';

const clientes = [
  {
    slug: 'clinica-x',
    contatosVinculados: [
      { nome: 'Érica', dmSlug: 'dm-5531999990000', dmSlugs: ['dm-5531999990000', 'dm-1234@lid'] },
      { nome: 'Sem DM', dmSlug: null },
    ],
  },
  { slug: 'loja-y', contatosVinculados: [] },
];

describe('interpretarEventoMensagem', () => {
  it('ignores a message from the account itself (fromMe)', () => {
    expect(
      interpretarEventoMensagem({ slug: 'clinica-x', fromMe: true, text: 'oi', origem: 'celular' }, clientes),
    ).toBeNull();
  });

  it('ignores an invalid payload or one without a slug', () => {
    expect(interpretarEventoMensagem(null, clientes)).toBeNull();
    expect(interpretarEventoMensagem('x', clientes)).toBeNull();
    expect(interpretarEventoMensagem({ fromMe: false, text: 'oi' }, clientes)).toBeNull();
  });

  it('direct group → the project itself, with author and preview', () => {
    const r = interpretarEventoMensagem(
      { slug: 'loja-y', fromMe: false, senderName: 'Paulo', text: 'tem novidade?', type: 'text' },
      clientes,
    );
    expect(r).toEqual({
      slugProjeto: 'loja-y',
      origemSlug: 'loja-y',
      autor: 'Paulo',
      previa: 'tem novidade?',
      tipo: 'text',
    });
  });

  it('DM vinculada → projeto do contato, autor marcado como DM', () => {
    const r = interpretarEventoMensagem(
      { slug: 'dm-5531999990000', fromMe: false, senderName: 'Dra. Érica', text: 'consegue hoje?' },
      clientes,
    );
    expect(r?.slugProjeto).toBe('clinica-x');
    expect(r?.origemSlug).toBe('dm-5531999990000');
    expect(r?.autor).toBe('Dra. Érica (DM)');
  });

  it('a DM linked by dmSlugs (LID) also resolves; without senderName uses the contact\'s name', () => {
    const r = interpretarEventoMensagem({ slug: 'dm-1234@lid', fromMe: false, text: 'oi' }, clientes);
    expect(r?.slugProjeto).toBe('clinica-x');
    expect(r?.autor).toBe('Érica (DM)');
  });

  it('a DM not linked to any project → null', () => {
    expect(
      interpretarEventoMensagem({ slug: 'dm-5511000000000', fromMe: false, text: 'oi' }, clientes),
    ).toBeNull();
  });

  it('reconnection replay: a message older than 90 s does not notify; recent and without timestamp pass', () => {
    const agora = Date.parse('2026-10-30T12:00:00.000Z');
    const base = { slug: 'loja-y', fromMe: false, text: 'oi' };
    expect(
      interpretarEventoMensagem({ ...base, timestamp: '2026-10-30T11:58:29.000Z' }, clientes, agora),
    ).toBeNull();
    expect(
      interpretarEventoMensagem({ ...base, timestamp: '2026-10-30T11:59:00.000Z' }, clientes, agora),
    ).not.toBeNull();
    expect(interpretarEventoMensagem(base, clientes, agora)).not.toBeNull();
    // epoch in seconds and in ms also count
    expect(interpretarEventoMensagem({ ...base, timestamp: agora / 1000 - 120 }, clientes, agora)).toBeNull();
    expect(interpretarEventoMensagem({ ...base, ts: agora - 5_000 }, clientes, agora)).not.toBeNull();
    // an unreadable timestamp does not bring down the notification
    expect(interpretarEventoMensagem({ ...base, timestamp: 'ontem' }, clientes, agora)).not.toBeNull();
  });
});

describe('epochDaMensagem', () => {
  it('reads ISO, ms and seconds', () => {
    expect(epochDaMensagem({ timestamp: '2026-07-14T17:14:35.000Z' })).toBe(Date.parse('2026-07-14T17:14:35.000Z'));
    expect(epochDaMensagem({ timestamp: 1_800_000_000_000 })).toBe(1_800_000_000_000);
    expect(epochDaMensagem({ timestamp: 1_800_000_000 })).toBe(1_800_000_000_000);
    expect(epochDaMensagem({ timestamp: '1800000000' })).toBe(1_800_000_000_000);
    expect(epochDaMensagem({})).toBeNull();
    expect(epochDaMensagem({ timestamp: '' })).toBeNull();
  });
});

describe('previaDaMensagem', () => {
  it('label by type when there is no text', () => {
    expect(previaDaMensagem({ type: 'audio', text: '' })).toBe('[audio]');
    expect(previaDaMensagem({ type: 'image' })).toBe('[image]');
    expect(previaDaMensagem({ type: 'video' })).toBe('[video]');
    expect(previaDaMensagem({ type: 'document' })).toBe('[document]');
    expect(previaDaMensagem({ type: 'sticker' })).toBe('[sticker]');
    expect(previaDaMensagem({ type: 'desconhecido' })).toBe('[mensagem]');
  });

  it('media caption wins over the label', () => {
    expect(previaDaMensagem({ type: 'image', text: 'olha isso' })).toBe('olha isso');
  });

  it('shortens long text and normalizes line breaks', () => {
    const longo = 'a'.repeat(200);
    const p = previaDaMensagem({ text: longo });
    expect(p.length).toBe(PREVIA_MAX_CHARS + 1);
    expect(p.endsWith('…')).toBe(true);
    expect(previaDaMensagem({ text: 'linha 1\n\nlinha  2' })).toBe('linha 1 linha 2');
  });
});

describe('FreioPorChat', () => {
  it('a burst from the same slug within 3 s = one sound', () => {
    const f = new FreioPorChat();
    const t0 = 10_000;
    expect(f.permitir('a', t0)).toBe(true);
    expect(f.permitir('a', t0 + 500)).toBe(false);
    expect(f.permitir('a', t0 + 1_500)).toBe(false);
    expect(f.permitir('a', t0 + 2_999)).toBe(false);
    expect(f.permitir('a', t0 + 3_000)).toBe(true);
  });

  it('slugs diferentes respeitam o freio global de 1 s', () => {
    const f = new FreioPorChat();
    const t0 = 10_000;
    expect(f.permitir('a', t0)).toBe(true);
    expect(f.permitir('b', t0 + 200)).toBe(false);
    expect(f.permitir('b', t0 + 1_000)).toBe(true);
    // 'a' stays locked by its own 3 s brake even with the global free
    expect(f.permitir('a', t0 + 2_500)).toBe(false);
  });

  it('a blocked attempt does not renew the window', () => {
    const f = new FreioPorChat();
    expect(f.permitir('a', 0)).toBe(true);
    expect(f.permitir('a', 2_900)).toBe(false);
    expect(f.permitir('a', 3_000)).toBe(true);
  });

  it('tocouRecentemente: a message sound in the last 2 s silences the transition, without recording', () => {
    const f = new FreioPorChat();
    expect(f.tocouRecentemente('a', 0)).toBe(false);
    expect(f.permitir('a', 1_000)).toBe(true);
    expect(f.tocouRecentemente('a', 1_150)).toBe(true);
    expect(f.tocouRecentemente(undefined, 1_150)).toBe(true); // global
    expect(f.tocouRecentemente('b', 2_500)).toBe(true); // 'b' never played, but the global still applies
    expect(f.tocouRecentemente('a', 2_500)).toBe(true); // 'a' ainda dentro dos 2 s
    expect(f.tocouRecentemente('b', 3_000)).toBe(false); // global expirou, 'b' nunca tocou
    expect(f.tocouRecentemente('a', 3_000)).toBe(false);
    // querying renews nothing: 'a' frees up again at 4 s as before
    expect(f.permitir('a', 3_999)).toBe(false);
    expect(f.permitir('a', 4_000)).toBe(true);
  });
});
