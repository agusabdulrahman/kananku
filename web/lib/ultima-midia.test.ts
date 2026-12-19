import { describe, expect, it } from 'vitest';
import type { MessageView } from './data';
import { ultimaMidiaPath } from './ultima-midia';

function m(p: { type: string; mediaPath?: string | null; ts: string }): MessageView {
  return {
    id: p.ts,
    group: 'G',
    timestamp: p.ts,
    type: p.type,
    text: '',
    mediaPath: p.mediaPath ?? null,
    transcript: null,
  } as MessageView;
}

const MSGS = [
  m({ type: 'text', ts: '1' }),
  m({ type: 'image', mediaPath: 'G/image/foto1.jpg', ts: '2' }),
  m({ type: 'audio', mediaPath: 'G/audio/a1.ogg', ts: '3' }),
  m({ type: 'image', mediaPath: 'G/image/foto2.jpg', ts: '4' }),
  m({ type: 'text', ts: '5' }),
];

describe('ultimaMidiaPath', () => {
  it('takes the LAST image (foto2, not foto1)', () => {
    expect(ultimaMidiaPath(MSGS, ['image', 'sticker'])).toBe('G/image/foto2.jpg');
  });

  it('takes the last of another type (audio)', () => {
    expect(ultimaMidiaPath(MSGS, ['audio', 'video'])).toBe('G/audio/a1.ogg');
  });

  it('null when there is no media of the type', () => {
    expect(ultimaMidiaPath(MSGS, ['document'])).toBeNull();
  });

  it('ignores a message of the right type but without mediaPath', () => {
    const msgs = [m({ type: 'image', mediaPath: null, ts: '1' })];
    expect(ultimaMidiaPath(msgs, ['image'])).toBeNull();
  });

  it('empty list → null', () => {
    expect(ultimaMidiaPath([], ['image'])).toBeNull();
  });
});
