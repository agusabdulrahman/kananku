import { describe, expect, it, vi } from 'vitest';
import { Relatorio, type RelatorioDeps } from './relatorio.js';
import type { ReportGroup } from './relatorio-core.js';

const AT_17 = Date.parse('2026-12-18T10:00:00Z'); // 17:00 WIB

function group(over: Partial<NonNullable<ReportGroup['report']>> = {}): ReportGroup {
  return {
    id: 'g@g.us',
    name: 'Team',
    slug: 'team',
    watch: true,
    report: {
      enabled: true,
      time: '17:00',
      timezone: 'Asia/Jakarta',
      days: [0, 1, 2, 3, 4, 5, 6],
      recipients: ['6281111111111', '6282222222222'],
      skipIfEmpty: true,
      ...over,
    },
  };
}

function setup(g: ReportGroup, generate: RelatorioDeps['generate']) {
  const sent: Array<[string, string]> = [];
  const markSent = vi.fn(async () => {});
  let now = AT_17;
  const r = new Relatorio({
    connected: () => true,
    groups: async () => [g],
    markSent,
    generate,
    sendText: async (jid, text) => void sent.push([jid, text]),
    selfJid: () => 'me@s.whatsapp.net',
    agora: () => now,
    esperar: async () => {},
  });
  return { r, sent, markSent, advance: (ms: number) => (now += ms) };
}

describe('Relatorio', () => {
  it('sends the report to every recipient and marks the day', async () => {
    const { r, sent, markSent } = setup(group(), async () => ({ status: 'ok', text: 'report' }));
    await r.passo();
    expect(sent.map(([j]) => j)).toEqual(['6281111111111@s.whatsapp.net', '6282222222222@s.whatsapp.net']);
    expect(markSent).toHaveBeenCalledWith('g@g.us', '2026-12-18');
  });

  it('skips and marks the day when the group was quiet', async () => {
    const { r, sent, markSent } = setup(group(), async () => ({ status: 'empty' }));
    await r.passo();
    expect(sent).toHaveLength(0);
    expect(markSent).toHaveBeenCalledOnce();
  });

  it('sends a short note on a quiet day when skipIfEmpty is off', async () => {
    const { r, sent } = setup(group({ skipIfEmpty: false }), async () => ({ status: 'empty' }));
    await r.passo();
    expect(sent[0]?.[1]).toContain('No messages today');
  });

  it('retries later after a failure and never repeats a delivered recipient', async () => {
    const generate = vi.fn(async () => ({ status: 'ok', text: 'report' }) as const);
    const g = group();
    const sent: string[] = [];
    let now = AT_17;
    let failOnce = true;
    const r = new Relatorio({
      connected: () => true,
      groups: async () => [g],
      markSent: async () => {},
      generate,
      sendText: async (jid) => {
        if (jid.startsWith('6282') && failOnce) {
          failOnce = false;
          throw new Error('boom');
        }
        sent.push(jid);
      },
      selfJid: () => null,
      agora: () => now,
      esperar: async () => {},
    });
    await r.passo(); // first recipient ok, second fails
    now += 60_000;
    await r.passo(); // too early to retry
    expect(sent).toHaveLength(1);
    now += 5 * 60_000;
    await r.passo(); // retry: only the second recipient
    expect(sent).toEqual(['6281111111111@s.whatsapp.net', '6282222222222@s.whatsapp.net']);
  });

  it('gives up after 3 failures and tells the operator once', async () => {
    const { r, sent, advance } = setup(group(), async () => {
      throw new Error('model down');
    });
    for (let i = 0; i < 5; i++) {
      await r.passo();
      advance(6 * 60_000);
    }
    const notices = sent.filter(([j]) => j === 'me@s.whatsapp.net');
    expect(notices).toHaveLength(1);
    expect(notices[0]?.[1]).toContain('model down');
  });
});
