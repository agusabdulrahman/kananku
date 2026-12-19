import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The contacts map reads DATA_DIR (resolved at the ./paths import from WAC_DATA_DIR).
let tmp: string;
let mod: typeof import('./contacts');

const linha = (sender: string, senderName: string) =>
  `${JSON.stringify({ id: `${sender}-${senderName}`, timestamp: '2026-10-07T12:00:00Z', sender, senderName })}\n`;

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wa-time-'));
  const data = join(tmp, 'data');
  await mkdir(join(data, 'grupo-a'), { recursive: true });
  await writeFile(
    join(data, 'grupo-a', 'messages.jsonl'),
    linha('100000000000001@lid', 'Ana Time') + linha('5511900000001@s.whatsapp.net', 'Ana Time'),
  );
  const sidecar = {
    version: 1,
    contacts: {
      '100000000000001': { phone: '5511900000001', lid: '100000000000001', name: 'Ana Time' },
      '5511900000001': { phone: '5511900000001', lid: '100000000000001', name: 'Ana Time' },
    },
  };
  await writeFile(join(data, '.contacts.json'), JSON.stringify(sidecar));
  // Marked before WhatsApp started sending the phone number: only the LID is stored.
  await writeFile(join(data, '.team.json'), JSON.stringify(['100000000000001']));
  process.env.WAC_DATA_DIR = data;
  mod = await import('./contacts');
});

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe('buildContacts and the team', () => {
  it('whoever was marked by LID is also on the team when writing by phone', async () => {
    const c = await mod.buildContacts();
    expect(mod.roleOf(c, '100000000000001')).toBe('team');
    expect(mod.roleOf(c, '5511900000001')).toBe('team');
  });
});
