import { describe, expect, it, vi } from 'vitest';
import type { MessageView } from './data';
import { buildReportInput, buildReportPrompt, generateGroupReport } from './relatorio-diario';

function msg(over: Partial<MessageView>): MessageView {
  return {
    id: Math.random().toString(36),
    timestamp: '2026-12-18T15:00:00.000Z',
    group: 'g',
    groupJid: 'g@g.us',
    sender: '5511',
    senderName: 'Ana',
    fromMe: false,
    type: 'text',
    text: 'hello',
    quotedText: null,
    quotedSender: null,
    mediaPath: null,
    transcript: null,
    reactions: [],
    receipt: null,
    poll: null,
    ...over,
  } as MessageView;
}

const DAY = '2026-12-18';

describe('buildReportInput', () => {
  it('keeps only the Brasília day, in order, with BRT hours', () => {
    const input = buildReportInput(
      [
        msg({ timestamp: '2026-12-18T10:00:00.000Z', text: 'later' }), // 17:00 WIB
        msg({ timestamp: '2026-12-18T02:00:00.000Z', text: 'earlier' }), // 09:00 WIB
        msg({ timestamp: '2026-12-17T10:00:00.000Z', text: 'yesterday' }),
        msg({ timestamp: '2026-12-18T18:00:00.000Z', text: 'after midnight' }), // 01:00 WIB on the 19th
      ],
      DAY,
    );
    expect(input.total).toBe(2);
    expect(input.transcript.split('\n')).toEqual(['[09:00] Ana: earlier', '[17:00] Ana: later']);
  });

  it('counts the day in the chosen Indonesian zone', () => {
    // 17:30Z = 00:30 on the 19th in WIB, 01:30 in WITA, 02:30 in WIT: none belong to the 18th.
    const late = [msg({ timestamp: '2026-12-18T17:30:00.000Z' })];
    expect(buildReportInput(late, DAY, 'Asia/Jakarta').total).toBe(0);
    // 16:30Z = 23:30 WIB (18th) but already 00:30 WITA (19th).
    const edge = [msg({ timestamp: '2026-12-18T16:30:00.000Z' })];
    expect(buildReportInput(edge, DAY, 'Asia/Jakarta').total).toBe(1);
    expect(buildReportInput(edge, DAY, 'Asia/Makassar').total).toBe(0);
  });

  it('lists client messages after the last reply as unanswered', () => {
    const input = buildReportInput(
      [
        msg({ timestamp: '2026-12-18T12:00:00.000Z', text: 'q1' }),
        msg({ timestamp: '2026-12-18T13:00:00.000Z', text: 'a1', fromMe: true }),
        msg({ timestamp: '2026-12-18T14:00:00.000Z', text: 'q2' }),
      ],
      DAY,
    );
    expect(input.unanswered).toEqual(['Ana: q2']);
  });

  it('labels media without text and uses transcripts', () => {
    const input = buildReportInput(
      [msg({ text: '', type: 'image' }), msg({ text: '', type: 'audio', transcript: 'spoken words' })],
      DAY,
    );
    expect(input.transcript).toContain('[image]');
    expect(input.transcript).toContain('spoken words');
  });

  it('drops the oldest lines when over budget', () => {
    const many = Array.from({ length: 200 }, (_, i) => msg({ text: `${i} ${'x'.repeat(500)}` }));
    const input = buildReportInput(many, DAY);
    expect(input.truncated).toBe(true);
    expect(input.transcript.length).toBeLessThanOrEqual(24_000);
    expect(input.transcript).toContain('199 ');
  });
});

describe('generateGroupReport', () => {
  it('returns empty without calling the model on a quiet day', async () => {
    const complete = vi.fn();
    const r = await generateGroupReport(
      { slug: 's', groupName: 'G', day: DAY },
      { readMessages: async () => [], complete },
    );
    expect(r).toEqual({ status: 'empty', total: 0 });
    expect(complete).not.toHaveBeenCalled();
  });

  it('prefixes the model answer with a header', async () => {
    const r = await generateGroupReport(
      { slug: 's', groupName: 'Team', day: DAY },
      { readMessages: async () => [msg({})], complete: async () => 'Summary\n- ok' },
    );
    expect(r.status).toBe('ok');
    if (r.status === 'ok') expect(r.text.startsWith('Daily report · Team · 2026-12-18')).toBe(true);
  });

  it('rejects an empty model answer', async () => {
    await expect(
      generateGroupReport({ slug: 's', groupName: 'G', day: DAY }, { readMessages: async () => [msg({})], complete: async () => '' }),
    ).rejects.toThrow();
  });
});

describe('buildReportPrompt', () => {
  it('asks for English output and includes the conversation', () => {
    const p = buildReportPrompt('G', DAY, buildReportInput([msg({ text: 'ship it' })], DAY));
    expect(p.system[0].text).toContain('Write in English');
    expect(p.messages[0].content).toContain('ship it');
  });
});
