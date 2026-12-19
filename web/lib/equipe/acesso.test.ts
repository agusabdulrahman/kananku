import { describe, expect, it } from 'vitest';
import type { Contacts } from '../contacts';
import { chatsEfetivos, ErroHttp, exigirChat, irmaosPermitidos, slugCanonico } from './acesso';

function contatos(phones: Array<[string, string]>): Contacts {
  return {
    names: new Map(),
    ownIds: new Set(),
    teamIds: new Set(),
    phones: new Map(phones),
    lids: new Set(phones.map(([lid]) => lid)),
    hasSidecar: true,
  };
}

describe('chatsEfetivos', () => {
  const c = contatos([['98200000000001', '5511999999999']]);
  const existentes = new Set(['grupo-a', 'dm-5511999999999', 'dm-98200000000001', 'dm-5511888888888']);

  it('a DM released by phone opens the LID sibling, and vice versa', () => {
    expect(chatsEfetivos(['dm-5511999999999'], c, existentes)).toEqual(new Set(['dm-5511999999999', 'dm-98200000000001']));
    expect(chatsEfetivos(['dm-98200000000001'], c, existentes)).toEqual(new Set(['dm-5511999999999', 'dm-98200000000001']));
  });
  it('does not open another person\'s DM nor an unreleased group', () => {
    const s = chatsEfetivos(['dm-5511999999999'], c, existentes);
    expect(s.has('dm-5511888888888')).toBe(false);
    expect(s.has('grupo-a')).toBe(false);
  });
  it('two LIDs of different people: releasing one\'s phone does not open the other\'s LID', () => {
    const dois = contatos([
      ['98200000000001', '5511999999999'],
      ['98200000000002', '5511888888888'],
    ]);
    const todos = new Set(['dm-5511999999999', 'dm-98200000000001', 'dm-5511888888888', 'dm-98200000000002']);
    const s = chatsEfetivos(['dm-5511999999999'], dois, todos);
    expect(s).toEqual(new Set(['dm-5511999999999', 'dm-98200000000001']));
    expect(s.has('dm-98200000000002')).toBe(false);
  });
  it('a group is itself', () => {
    expect(chatsEfetivos(['grupo-a'], c, existentes)).toEqual(new Set(['grupo-a']));
  });
  it('a sibling that does not exist in the collector does not enter; the released slug always stays', () => {
    expect(chatsEfetivos(['dm-5511999999999'], c, new Set())).toEqual(new Set(['dm-5511999999999']));
  });
});

describe('irmaosPermitidos', () => {
  const c = contatos([['98200000000001', '5511999999999']]);
  const existentes = new Set(['dm-5511999999999', 'dm-98200000000001', 'grupo-a']);

  it('DM: its own slug and the released sibling (phone first)', () => {
    const chats = new Set(['dm-5511999999999', 'dm-98200000000001']);
    expect(irmaosPermitidos(chats, 'dm-98200000000001', c, existentes)).toEqual(['dm-5511999999999', 'dm-98200000000001']);
  });
  it('a sibling outside the released list does not enter', () => {
    expect(irmaosPermitidos(new Set(['dm-98200000000001']), 'dm-98200000000001', c, existentes)).toEqual(['dm-98200000000001']);
  });
  it('a group is only itself', () => {
    expect(irmaosPermitidos(new Set(['grupo-a']), 'grupo-a', c, existentes)).toEqual(['grupo-a']);
  });
});

describe('exigirChat', () => {
  it('a chat outside the list is 404', () => {
    const a = { usuario: {} as never, chats: new Set(['grupo-a']) };
    expect(() => exigirChat(a, 'grupo-a')).not.toThrow();
    try {
      exigirChat(a, 'grupo-b');
      throw new Error('devia ter lançado');
    } catch (e) {
      expect(e).toBeInstanceOf(ErroHttp);
      expect((e as ErroHttp).status).toBe(404);
    }
  });
});

describe('slugCanonico', () => {
  const c = contatos([
    ['98200000000001', '5511999999999'],
    ['98200000000002', '5511999999999'],
  ]);
  it('the phone one, when it is among the siblings', () => {
    expect(slugCanonico(['dm-98200000000001', 'dm-5511999999999'], c)).toBe('dm-5511999999999');
  });
  it('only LIDs: the same result in any order', () => {
    expect(slugCanonico(['dm-98200000000002', 'dm-98200000000001'], c)).toBe('dm-98200000000001');
    expect(slugCanonico(['dm-98200000000001', 'dm-98200000000002'], c)).toBe('dm-98200000000001');
  });
  it('a group is itself', () => {
    expect(slugCanonico(['grupo-a'], c)).toBe('grupo-a');
  });
});
