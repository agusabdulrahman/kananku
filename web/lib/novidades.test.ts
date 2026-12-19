import { describe, expect, it } from 'vitest';
import type { Contacts } from './contacts';
import type { MessageView } from './data';
import { selectNew } from './novidades';

const contacts = {
  names: new Map<string, string>(),
  ownIds: new Set(['5500']), // eu
  teamIds: new Set(['5511']), // meu time
  phones: new Map<string, string>(),
  lids: new Set<string>(),
  hasSidecar: false,
} as Contacts;

/** Minimal MessageView for selectNew (only the fields it reads). */
function msg(p: Partial<MessageView> & { timestamp: string; sender: string }): MessageView {
  return {
    id: p.sender + p.timestamp,
    group: 'G',
    groupJid: 'g@g.us',
    senderName: p.senderName ?? p.sender,
    type: p.type ?? 'text',
    text: p.text ?? 'oi',
    quotedText: null,
    mediaPath: null,
    transcript: null,
    reactions: [],
    receipt: null,
    poll: null,
    ...p,
  } as MessageView;
}

const ME = '5500@s.whatsapp.net';
const TEAM = '5511@s.whatsapp.net';
const CLIENT = '5522@s.whatsapp.net';

describe('selectNew', () => {
  it('takes only client messages after since (strict)', () => {
    const msgs = [
      msg({ timestamp: '2026-06-24T10:00:00.000Z', sender: CLIENT, text: 'antiga' }),
      msg({ timestamp: '2026-06-24T11:00:00.000Z', sender: CLIENT, text: 'no since' }),
      msg({ timestamp: '2026-06-24T12:00:00.000Z', sender: CLIENT, text: 'nova' }),
    ];
    const { mensagens, latest } = selectNew(msgs, '2026-06-24T11:00:00.000Z', contacts);
    expect(mensagens).toHaveLength(1);
    expect(mensagens[0].texto).toBe('nova');
    expect(latest).toBe('2026-06-24T12:00:00.000Z');
  });

  it('discards fromMe and my team\'s messages, but advances the checkpoint to the end', () => {
    const msgs = [
      msg({ timestamp: '2026-06-24T12:00:00.000Z', sender: CLIENT, text: 'cliente' }),
      msg({ timestamp: '2026-06-24T12:01:00.000Z', sender: TEAM, text: 'time' }),
      msg({ timestamp: '2026-06-24T12:02:00.000Z', sender: ME, fromMe: true, text: 'eu' }),
    ];
    const { mensagens, latest } = selectNew(msgs, undefined, contacts);
    expect(mensagens.map((m) => m.texto)).toEqual(['cliente']);
    // latest advances to the last one (even if it is mine) so it does not re-scan later.
    expect(latest).toBe('2026-06-24T12:02:00.000Z');
  });

  it('missing since brings all the client ones', () => {
    const msgs = [
      msg({ timestamp: '2026-06-24T09:00:00.000Z', sender: CLIENT, text: 'a' }),
      msg({ timestamp: '2026-06-24T10:00:00.000Z', sender: CLIENT, text: 'b' }),
    ];
    expect(selectNew(msgs, undefined, contacts).mensagens).toHaveLength(2);
  });

  it('labels media with no text', () => {
    const msgs = [msg({ timestamp: '2026-06-24T12:00:00.000Z', sender: CLIENT, type: 'audio', text: '' })];
    expect(selectNew(msgs, undefined, contacts).mensagens[0].texto).toBe('[audio]');
  });

  it('nothing new → empty and latest null', () => {
    const msgs = [msg({ timestamp: '2026-06-24T09:00:00.000Z', sender: CLIENT })];
    const r = selectNew(msgs, '2026-06-24T10:00:00.000Z', contacts);
    expect(r.mensagens).toEqual([]);
    expect(r.latest).toBeNull();
    expect(r.ignoradasNaoCliente).toBe(0);
  });

  it('includes the reply (citacao/citacao_de) when the msg replies to another', () => {
    const msgs = [
      msg({
        timestamp: '2026-06-24T12:00:00.000Z',
        sender: CLIENT,
        text: 'pode sim',
        quotedText: 'consigo entregar amanhã?',
        quotedSender: '5500@s.whatsapp.net',
      }),
    ];
    const r = selectNew(msgs, undefined, contacts);
    expect(r.mensagens[0].citacao).toBe('consigo entregar amanhã?');
    expect(r.mensagens[0].citacao_de).toBeDefined();
  });

  it('without a reply, citacao is absent', () => {
    const msgs = [msg({ timestamp: '2026-06-24T12:00:00.000Z', sender: CLIENT, text: 'oi' })];
    const r = selectNew(msgs, undefined, contacts);
    expect(r.mensagens[0].citacao).toBeUndefined();
    expect(r.mensagens[0].citacao_de).toBeUndefined();
  });

  it('counts the ones ignored by role (internal group: team only) without counting fromMe', () => {
    // group where everyone is team → mensagens=0 but
    // ignoradasNaoCliente>0, pra distinguir de "nada novo".
    const msgs = [
      msg({ timestamp: '2026-06-24T12:00:00.000Z', sender: TEAM, text: 'a' }),
      msg({ timestamp: '2026-06-24T12:01:00.000Z', sender: TEAM, text: 'b' }),
      msg({ timestamp: '2026-06-24T12:02:00.000Z', sender: ME, fromMe: true, text: 'minha' }),
    ];
    const r = selectNew(msgs, undefined, contacts);
    expect(r.mensagens).toEqual([]);
    expect(r.ignoradasNaoCliente).toBe(2); // the 2 from the team; mine (fromMe) does not count
  });
});
