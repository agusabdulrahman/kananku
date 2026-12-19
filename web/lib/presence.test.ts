import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The presence sidecar derives from DATA_DIR (resolved at the ./paths import).
let tmp: string;
let mod: typeof import('./presence');

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wa-presenca-'));
  await mkdir(join(tmp, 'data'), { recursive: true });
  process.env.WAC_DATA_DIR = join(tmp, 'data');
  mod = await import('./presence');
});

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

async function gravar(presences: Record<string, unknown>) {
  await writeFile(join(tmp, 'data', '.presence.json'), JSON.stringify({ version: 1, updatedAt: '', presences }));
}

describe('readPresence', () => {
  it('says who is typing in the group (only the participant\'s number)', async () => {
    await gravar({
      g: { chatJid: '1@g.us', participant: '5511999998888:3@s.whatsapp.net', state: 'composing', lastSeen: null, updatedAt: Date.now() },
    });
    expect(await mod.readPresence('g')).toEqual({ status: 'typing', lastSeen: null, participante: '5511999998888' });
  });

  it('without a known participant, participant is null', async () => {
    await gravar({ d: { chatJid: '2@s.whatsapp.net', participant: '', state: 'available', lastSeen: 10, updatedAt: Date.now() } });
    expect(await mod.readPresence('d')).toEqual({ status: 'online', lastSeen: 10, participante: null });
  });

  it('typing that is too old becomes just last seen', async () => {
    await gravar({ g: { chatJid: '1@g.us', participant: '55@s.whatsapp.net', state: 'composing', lastSeen: 5, updatedAt: Date.now() - 60_000 } });
    expect(await mod.readPresence('g')).toEqual({ status: 'offline', lastSeen: 5, participante: '55' });
  });
});
