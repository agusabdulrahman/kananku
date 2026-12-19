import { describe, expect, it } from 'vitest';
import { compact } from './context';
import type { Contacts } from './contacts';
import type { MessageView } from './data';

const c = {
  names: new Map<string, string>(),
  ownIds: new Set<string>(),
  teamIds: new Set<string>(),
  phones: new Map<string, string>(),
  lids: new Set<string>(),
  hasSidecar: false,
} as Contacts;

function msg(p: Partial<MessageView> & { type: string }): MessageView {
  return {
    id: 'x',
    group: 'G',
    groupJid: 'g@g.us',
    sender: '5522@s.whatsapp.net',
    senderName: 'Fulano',
    timestamp: '2026-06-26T12:00:00.000Z',
    fromMe: false,
    text: p.text ?? '',
    quotedText: null,
    quotedSender: null,
    mediaPath: null,
    transcript: null,
    reactions: [],
    receipt: null,
    poll: null,
    ...p,
  } as MessageView;
}

describe('compact — id', () => {
  it('exposes the message id (it is the msgId that editar_mensagem/reagir expect)', () => {
    const r = compact(msg({ type: 'text', text: 'oi', id: 'ABC123' }), c);
    expect(r.id).toBe('ABC123');
  });
});

describe('compact — caption vs text', () => {
  it('text on a VIDEO message becomes a caption (not text)', () => {
    const r = compact(msg({ type: 'video', text: 'olha a tela de login', mediaPath: 'G/video/v.mp4' }), c);
    expect(r.legenda).toBe('olha a tela de login');
    expect(r.texto).toBeUndefined();
  });

  it('text on a TEXT message becomes text (not a caption)', () => {
    const r = compact(msg({ type: 'text', text: 'viu? era isso' }), c);
    expect(r.texto).toBe('viu? era isso');
    expect(r.legenda).toBeUndefined();
  });

  it('a video WITHOUT a caption brings neither text nor caption', () => {
    const r = compact(msg({ type: 'video', text: '', mediaPath: 'G/video/v.mp4' }), c);
    expect(r.texto).toBeUndefined();
    expect(r.legenda).toBeUndefined();
  });

  it('an image with a caption also becomes a caption', () => {
    const r = compact(msg({ type: 'image', text: 'quem vc acha que ganha?', mediaPath: 'G/image/i.jpg' }), c);
    expect(r.legenda).toBe('quem vc acha que ganha?');
    expect(r.texto).toBeUndefined();
  });
});

describe('compact — midia_pendente', () => {
  it('media without a local file marks midia_pendente (it is in the cloud)', () => {
    const r = compact(msg({ type: 'video', mediaPath: null }), c);
    expect(r.midia_pendente).toBe(true);
  });

  it('media WITH a file does not mark pending', () => {
    const r = compact(msg({ type: 'video', mediaPath: 'G/video/v.mp4' }), c);
    expect(r.midia_pendente).toBeUndefined();
  });

  it('text never marks pending (it has no file)', () => {
    const r = compact(msg({ type: 'text', text: 'oi', mediaPath: null }), c);
    expect(r.midia_pendente).toBeUndefined();
  });

  it('location (non-text with no file) does not mark pending', () => {
    const r = compact(msg({ type: 'location', mediaPath: null }), c);
    expect(r.midia_pendente).toBeUndefined();
  });
});
