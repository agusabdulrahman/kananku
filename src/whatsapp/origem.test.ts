import { describe, expect, it } from 'vitest';
import { origemDe } from './origem.js';

function wa(over: { fromMe?: boolean; id?: string; bot?: boolean; biz?: boolean }) {
  return {
    key: {
      remoteJid: '5511999999999@s.whatsapp.net',
      fromMe: over.fromMe ?? true,
      id: over.id ?? '2AA364FEE9990F4C1BC5',
    },
    message: over.bot
      ? { conversation: 'x', messageContextInfo: { botMetadata: { personaId: 'p' } } }
      : { conversation: 'x' },
    is1PBizBotMessage: over.biz ?? null,
  };
}

describe('origemDe', () => {
  it('a received message (not fromMe) has no origem', () => {
    expect(origemDe(wa({ fromMe: false }))).toBeUndefined();
  });

  it('fromMe with a 20-hex id (main device) is celular', () => {
    expect(origemDe(wa({ id: '2AA364FEE9990F4C1BC5' }))).toBe('celular');
  });

  it('fromMe with id 3EB0 + 18 hex (web client) is web', () => {
    expect(origemDe(wa({ id: '3EB0608D240A0F7CCFAE12' }))).toBe('web');
  });

  it('Meta business bot (is1PBizBotMessage) is ia_meta', () => {
    expect(origemDe(wa({ biz: true }))).toBe('ia_meta');
  });

  it('botMetadata in the context is ia_meta even without fromMe', () => {
    expect(origemDe(wa({ fromMe: false, bot: true }))).toBe('ia_meta');
  });
});
