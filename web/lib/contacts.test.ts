import { describe, expect, it } from 'vitest';
import { type Contacts, sendableDmJid } from './contacts';

function contacts(p: Partial<Contacts> = {}): Contacts {
  return {
    names: new Map(),
    ownIds: new Set(),
    teamIds: new Set(),
    phones: new Map(),
    lids: new Set(),
    hasSidecar: true,
    ...p,
  };
}

describe('sendableDmJid', () => {
  it('LID with a phone in the sidecar → real phone (the LID-without-phone bug)', () => {
    // Sidecar (exemplo): 100000000000001 (LID) → 551199999999 (telefone).
    const c = contacts({
      phones: new Map([['100000000000001', '551199999999']]),
      lids: new Set(['100000000000001']),
    });
    // Antes: virava 100000000000001@s.whatsapp.net (destino inexistente, msg fantasma).
    expect(sendableDmJid(c, '100000000000001')).toBe('551199999999@s.whatsapp.net');
  });

  it('plain phone (no map) → @s.whatsapp.net', () => {
    expect(sendableDmJid(contacts(), '551199999999')).toBe('551199999999@s.whatsapp.net');
  });

  it('known LID WITHOUT a phone → @lid (valid destination, not @s.whatsapp.net)', () => {
    const c = contacts({ lids: new Set(['999888777666555']) });
    expect(sendableDmJid(c, '999888777666555')).toBe('999888777666555@lid');
  });

  it('short/invalid user-part → null (does not send blindly)', () => {
    expect(sendableDmJid(contacts(), '123')).toBeNull();
    expect(sendableDmJid(contacts(), '')).toBeNull();
  });
});

// ── displayNameOf: nunca vazar JID/“desconhecido” pra UI ─────────────────────
import { displayNameOf, formatPhoneBR } from './contacts';

describe('displayNameOf', () => {
  const c = {
    names: new Map([
      ['100000000000777', 'Daniel Souza'],
      ['5544900000001', 'Fulano 44'],
    ]),
    ownIds: new Set<string>(),
    teamIds: new Set<string>(),
    phones: new Map([['10000000000088', '5511987654321']]),
    lids: new Set(['10000000000088']),
    hasSidecar: true,
  } as never;

  it('an existing readable name passes straight through', () => {
    expect(displayNameOf(c, 'Pedro Lima', 'qualquer')).toBe('Pedro Lima');
  });

  it('an index contaminated with "desconhecido" does not leak to the UI', () => {
    const sujo = {
      ...(c as object),
      names: new Map([['554590000002', 'desconhecido']]),
    } as never;
    expect(displayNameOf(sujo, 'desconhecido', '554590000002')).toBe('+55 45 9000-0002');
  });

  it('a numeric senderName resolves through the contacts index', () => {
    expect(displayNameOf(c, '100000000000777', '100000000000777')).toBe('Daniel Souza');
  });

  it('"desconhecido" with a known id resolves through the index', () => {
    expect(displayNameOf(c, 'desconhecido', '5544900000001')).toBe('Fulano 44');
  });

  it('no name but with a phone in the sidecar → formatted phone', () => {
    expect(displayNameOf(c, 'desconhecido', '10000000000088')).toBe('+55 11 98765-4321');
  });

  it('nothing known → formatted number if it looks like a phone, otherwise "Contato"', () => {
    expect(displayNameOf(c, '5531999887766', '5531999887766')).toBe('+55 31 99988-7766');
    expect(displayNameOf(c, 'desconhecido', '999')).toBe('Contato');
  });
});

describe('formatPhoneBR', () => {
  it('formats a 13-digit BR number', () => {
    expect(formatPhoneBR('5544900000001')).toBe('+55 44 90000-0001');
  });
  it('a non-BR or short number comes out with + in front', () => {
    expect(formatPhoneBR('14155552671')).toBe('+14155552671');
  });
});

// ── My team: LID and phone of the same person are one person ───────────────
import { pessoaDe, pessoasDoTime, timeAlternado } from './contacts';

describe('pessoas do time', () => {
  // Ana speaks through both ids (LID and phone); Bia only by phone; the sidecar links Ana's LID to her phone.
  const base = () =>
    contacts({
      names: new Map([
        ['100000000000001', 'Ana Time'],
        ['5511900000001', 'Ana Time'],
        ['5511900000002', 'Bia'],
        ['5511900000003', 'Bia'],
        ['5511900000009', 'Eu'],
      ]),
      ownIds: new Set(['5511900000009']),
      phones: new Map([
        ['100000000000001', '5511900000001'],
        ['5511900000001', '5511900000001'],
      ]),
      lids: new Set(['100000000000001']),
    });

  it('a LID linked to a phone and the phone itself give the same person', () => {
    const c = base();
    expect(pessoaDe(c, '100000000000001')).toBe('5511900000001');
    expect(pessoaDe(c, '5511900000001')).toBe('5511900000001');
    expect(pessoaDe(c, '5511900000002')).toBe('5511900000002');
  });

  it('lists one row per person, without you, and namesakes with different phones stay separate', () => {
    const linhas = pessoasDoTime(base());
    expect(linhas.map((l) => [l.id, l.name])).toEqual([
      ['5511900000001', 'Ana Time'],
      ['5511900000002', 'Bia'],
      ['5511900000003', 'Bia'],
    ]);
  });

  it('an id that counts as you leaves the row, and the person stays listed through the other ids', () => {
    // Another account of the operator: the phone sent messages as you, the LID writes as a participant.
    const c = contacts({
      names: new Map([
        ['200000000000002', 'Outra conta'],
        ['5511900000007', 'Outra conta'],
      ]),
      ownIds: new Set(['5511900000007']),
      phones: new Map([
        ['200000000000002', '5511900000007'],
        ['5511900000007', '5511900000007'],
      ]),
      teamIds: new Set(['200000000000002']),
    });
    expect(pessoasDoTime(c)).toEqual([{ id: '5511900000007', ids: ['200000000000002'], name: 'Outra conta', role: 'team' }]);
  });

  it('the row carries all the person\'s ids, so the conversation recognizes the team through any of them', () => {
    const ana = pessoasDoTime(base()).find((l) => l.id === '5511900000001');
    expect(ana?.ids.sort()).toEqual(['100000000000001', '5511900000001']);
  });

  it('the person appears on the team when any of their ids is marked', () => {
    const c = { ...base(), teamIds: new Set(['100000000000001']) };
    expect(pessoasDoTime(c).find((l) => l.id === '5511900000001')?.role).toBe('team');
  });

  it('marking through the row saves the LID and the phone', () => {
    expect(timeAlternado(base(), [], '5511900000001', true).sort()).toEqual(['100000000000001', '5511900000001']);
  });

  it('unmarking removes both ids, even when only one was saved', () => {
    expect(timeAlternado(base(), ['100000000000001', '5511900000002'], '5511900000001', false)).toEqual(['5511900000002']);
  });

  it('marking another person completes whoever was marked by only one id', () => {
    expect(timeAlternado(base(), ['100000000000001'], '5511900000002', true).sort()).toEqual([
      '100000000000001',
      '5511900000001',
      '5511900000002',
    ]);
  });
});
