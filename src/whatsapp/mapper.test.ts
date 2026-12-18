import type { WAMessage, WASocket } from 'baileys';
import { describe, expect, it } from 'vitest';
import { mapMessage, mapPoll, mapReaction } from './mapper.js';

// In a DM WhatsApp sends `key.participant` as an empty string (not null): the
// sender must fall back to `remoteJid`, as when the field came absent.
const DM = '5511999999999@s.whatsapp.net';
const sock = { user: { id: '5511888888888:2@s.whatsapp.net' } } as unknown as WASocket;

function recebidaNaDm(extra: Partial<WAMessage> = {}): WAMessage {
  return {
    key: { remoteJid: DM, fromMe: false, id: 'ABC123', participant: '' },
    message: { conversation: 'oi' },
    messageTimestamp: 1_700_000_000,
    pushName: 'Fulano',
    ...extra,
  } as WAMessage;
}

describe('mentions', () => {
  const GRP = '120363000000000000@g.us';
  const grupo = (message: WAMessage['message']): WAMessage =>
    ({
      key: { remoteJid: GRP, fromMe: false, id: 'M1', participant: '5511777777777@s.whatsapp.net' },
      message,
      messageTimestamp: 1_700_000_000,
      pushName: 'Fulano',
    }) as WAMessage;

  it('keeps the tagged JIDs, deduplicated', () => {
    const m = mapMessage(
      grupo({
        extendedTextMessage: {
          text: '@bot quanto custa?',
          contextInfo: { mentionedJid: ['5511888888888@s.whatsapp.net', '5511888888888@s.whatsapp.net', '1234@lid'] },
        },
      }),
      sock,
      'Grupo',
    );
    expect(m?.mentionedJids).toEqual(['5511888888888@s.whatsapp.net', '1234@lid']);
  });

  it('has no mentionedJids field when nobody is tagged', () => {
    const m = mapMessage(grupo({ conversation: 'oi' }), sock, 'Grupo');
    expect(m).not.toHaveProperty('mentionedJids');
  });
});

describe('remetente em DM com participant vazio', () => {
  it('a received message has the remoteJid as sender', () => {
    const m = mapMessage(recebidaNaDm(), sock, 'Fulano');
    expect(m?.sender).toBe(DM);
  });

  it('without pushName, the name does not come out empty', () => {
    const m = mapMessage(recebidaNaDm({ pushName: null }), sock, 'Fulano');
    expect(m?.senderName).toBe('desconhecido');
  });

  it('a quote with an empty participant does not become an empty author', () => {
    const m = mapMessage(
      recebidaNaDm({
        message: {
          extendedTextMessage: {
            text: 'resposta',
            contextInfo: { quotedMessage: { conversation: 'original' }, participant: '' },
          },
        },
      }),
      sock,
      'Fulano',
    );
    expect(m?.quotedText).toBe('original');
    expect(m?.quotedSender).toBeNull();
  });

  it('in a group the participant remains the sender', () => {
    const m = mapMessage(
      recebidaNaDm({
        key: {
          remoteJid: '120363000000000000@g.us',
          fromMe: false,
          id: 'GRP1',
          participant: '5511777777777@s.whatsapp.net',
        },
      }),
      sock,
      'Grupo',
    );
    expect(m?.sender).toBe('5511777777777@s.whatsapp.net');
  });

  it('a reaction in the DM has the remoteJid as author', () => {
    const r = mapReaction(
      {
        key: { remoteJid: DM, id: 'ALVO1' },
        reaction: {
          key: { remoteJid: DM, fromMe: false, participant: '' },
          text: '👍',
          senderTimestampMs: 1_700_000_000_000,
        },
      },
      'Fulano',
    );
    expect(r?.reactor).toBe(DM);
    expect(r?.reactorName).toBe('5511999999999');
  });

  it('a poll in the DM has the remoteJid as author', () => {
    const p = mapPoll(
      recebidaNaDm({
        message: {
          pollCreationMessageV3: {
            name: 'Qual dia?',
            options: [{ optionName: 'segunda' }, { optionName: 'terça' }],
            selectableOptionsCount: 1,
          },
          messageContextInfo: { messageSecret: new Uint8Array(32).fill(7) },
        },
      }),
      'Fulano',
    );
    expect(p?.creatorJid).toBe(DM);
  });
});

describe('duração e páginas da mídia', () => {
  it('video and audio keep the seconds; a document keeps the pages', () => {
    const video = mapMessage(
      recebidaNaDm({ message: { videoMessage: { seconds: 312, mimetype: 'video/mp4' } } }),
      sock,
      'Fulano',
    );
    expect(video?.duracao_s).toBe(312);
    const audio = mapMessage(
      recebidaNaDm({ message: { audioMessage: { seconds: 48, mimetype: 'audio/ogg' } } }),
      sock,
      'Fulano',
    );
    expect(audio?.duracao_s).toBe(48);
    const doc = mapMessage(
      recebidaNaDm({
        message: {
          documentMessage: { pageCount: 7, fileName: 'proposta.pdf', mimetype: 'application/pdf' },
        },
      }),
      sock,
      'Fulano',
    );
    expect(doc?.paginas).toBe(7);
    expect(mapMessage(recebidaNaDm(), sock, 'Fulano')).not.toHaveProperty('duracao_s');
  });
});
