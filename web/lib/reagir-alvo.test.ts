import { describe, expect, it } from 'vitest';
import { slugify } from './slug';
import { alvoDaReacao, pastaDoChat } from './reagir-alvo';

describe('pastaDoChat', () => {
  it('uses the destination\'s canonical slug (input by slug)', () => {
    expect(pastaDoChat({ slug: 'acme-corp' }, 'acme-corp')).toBe('acme-corp');
  });

  it('uses the canonical slug when the input is the exact name', () => {
    expect(pastaDoChat({ slug: 'acme-corp' }, 'Acme Corp')).toBe('acme-corp');
  });

  it('uses the canonical slug when the input is a group jid (not slugify of the jid)', () => {
    const jid = '120363000000000001@g.us';
    expect(pastaDoChat({ slug: 'acme-corp' }, jid)).toBe('acme-corp');
    // prova do bug: slugify(jid) aponta pra pasta inexistente
    expect(slugify(jid)).toBe('120363000000000001-g-us');
  });

  it('uses the canonical slug when the input is dm-<number>', () => {
    expect(pastaDoChat({ slug: 'dm-551199999999' }, 'dm-551199999999')).toBe('dm-551199999999');
  });

  it('uses the canonical slug when the input is a DM jid (not slugify of the jid)', () => {
    const jid = '551199999999@s.whatsapp.net';
    expect(pastaDoChat({ slug: 'dm-551199999999' }, jid)).toBe('dm-551199999999');
    expect(slugify(jid)).toBe('551199999999-s-whatsapp-net');
  });

  it('falls back to slugify when the destination brought no slug', () => {
    expect(pastaDoChat({}, 'Acme Corp')).toBe('acme-corp');
  });
});

describe('alvoDaReacao', () => {
  const msgs = [
    { id: 'M1', fromMe: false, sender: '551188888888@s.whatsapp.net' },
    { id: 'M2', fromMe: true, sender: '551177777777@s.whatsapp.net' },
    { id: 'M3', fromMe: false, sender: null },
  ];

  it('resolves participant when the msg is from third parties', () => {
    expect(alvoDaReacao(msgs, 'M1')).toEqual({
      found: true,
      fromMe: false,
      participant: '551188888888@s.whatsapp.net',
    });
  });

  it('omits participant when fromMe', () => {
    expect(alvoDaReacao(msgs, 'M2')).toEqual({
      found: true,
      fromMe: true,
      participant: undefined,
    });
  });

  it('participant undefined when sender is absent', () => {
    expect(alvoDaReacao(msgs, 'M3')).toEqual({
      found: true,
      fromMe: false,
      participant: undefined,
    });
  });

  it('found:false when msgId is not in the history', () => {
    expect(alvoDaReacao(msgs, 'MISSING')).toEqual({ found: false });
  });
});
