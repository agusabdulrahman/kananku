import { describe, expect, it } from 'vitest';
import type { Contacts } from './contacts';
import { agruparConversas, avaliarConversa, candidatosDoInbox } from './inbox';

const grupos = [{ slug: 'a' }, { slug: 'b' }, { slug: 'c' }];
const muted = { b: true };

describe('candidatosDoInbox', () => {
  it('owner: everyone except the muted (the usual behavior)', () => {
    expect(candidatosDoInbox(grupos, muted).map((g) => g.slug)).toEqual(['a', 'c']);
  });
  it('attendant: only their chats, and the owner\'s mute hides nothing', () => {
    const r = candidatosDoInbox(grupos, muted, { slugs: new Set(['b', 'c']), ignorarSilenciados: true });
    expect(r.map((g) => g.slug)).toEqual(['b', 'c']);
  });
  it('slug filter without ignoring muted ones', () => {
    expect(candidatosDoInbox(grupos, muted, { slugs: new Set(['a', 'b']) }).map((g) => g.slug)).toEqual(['a']);
  });
});

describe('split conversation (DM phone × LID) in awaiting reply', () => {
  const tel = 'dm-5511999999999';
  const lid = 'dm-98200000000001';
  const contatos = { names: new Map(), ownIds: new Set(['5511000000000']), teamIds: new Set(), phones: new Map(), lids: new Set(), hasSidecar: true } as Contacts;
  const msg = (id: string, timestamp: string, fromMe: boolean) => ({
    id, timestamp, fromMe, type: 'text' as const, text: fromMe ? 'respondido' : 'oi',
    sender: fromMe ? '5511000000000@s.whatsapp.net' : '5511999999999@s.whatsapp.net', senderName: fromMe ? 'Você' : 'Fulano',
  });

  it('groups the siblings under the canonical slug and keeps the others', () => {
    const canonicoDe = (s: string) => (s === lid ? tel : s);
    const r = agruparConversas([{ slug: lid }, { slug: 'grupo-a' }, { slug: tel }], canonicoDe);
    expect(r).toEqual([
      { slug: tel, membros: [{ slug: lid }, { slug: tel }] },
      { slug: 'grupo-a', membros: [{ slug: 'grupo-a' }] },
    ]);
    expect(agruparConversas([{ slug: 'a' }, { slug: 'b' }]).map((x) => x.slug)).toEqual(['a', 'b']);
  });
  it('a reply saved on the other sibling counts: nobody waiting', () => {
    const doTelefone = [msg('1', '2026-10-01T10:00:00.000Z', false)];
    const doLid = [msg('2', '2026-10-01T10:05:00.000Z', true)];
    expect(avaliarConversa([doTelefone], contatos)?.reason).toBe('client-waiting');
    expect(avaliarConversa([doTelefone, doLid], contatos)).toBeNull();
  });
  it('the wait starts at the 1st unanswered message adding both sides, without duplicating the same id', () => {
    const doTelefone = [msg('1', '2026-10-01T10:00:00.000Z', true), msg('3', '2026-10-01T10:10:00.000Z', false)];
    const doLid = [msg('2', '2026-10-01T10:05:00.000Z', false), msg('3', '2026-10-01T10:10:00.000Z', false)];
    const v = avaliarConversa([doTelefone, doLid], contatos);
    expect(v).toMatchObject({ reason: 'client-waiting', waitingSince: '2026-10-01T10:05:00.000Z', timestamp: '2026-10-01T10:10:00.000Z' });
  });
});
