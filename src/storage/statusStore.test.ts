import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { StatusStore } from './statusStore.js';

async function readStatusFile(dataDir: string): Promise<{ connection: string; qr: string | null }> {
  const raw = await readFile(join(dataDir, '.collector-status.json'), 'utf8');
  return JSON.parse(raw);
}

describe('StatusStore', () => {
  it('persists the logged_out state', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-status-'));
    const store = new StatusStore(dataDir);

    await store.setConnection('logged_out', null);

    const status = await readStatusFile(dataDir);
    expect(status.connection).toBe('logged_out');
  });

  it('creates the missing directory and writes the status without rejecting', async () => {
    const dataDir = join(await mkdtemp(join(tmpdir(), 'wac-status-')), 'ainda-nao-existe');
    const store = new StatusStore(dataDir);

    await expect(store.setConnection('open', null)).resolves.toBeUndefined();

    const status = await readStatusFile(dataDir);
    expect(status.connection).toBe('open');
  });

  it('a real write failure (unwritable path) rejects the promise for the caller to handle', async () => {
    // A file in place of a directory prevents any write (ENOTDIR/EEXIST),
    // like a full or permissionless disk: the error must reach the caller.
    const blocker = join(await mkdtemp(join(tmpdir(), 'wac-status-')), 'arquivo');
    await writeFile(blocker, 'não é diretório', 'utf8');
    const store = new StatusStore(join(blocker, 'sub'));

    await expect(store.setConnection('open', null)).rejects.toThrow();
  });

  it('a QR after logged_out returns the state to qr', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-status-'));
    const store = new StatusStore(dataDir);

    await store.setConnection('logged_out', null);
    await store.setConnection(undefined, 'QR-DATA');

    const status = await readStatusFile(dataDir);
    expect(status.connection).toBe('qr');
    expect(status.qr).toBe('QR-DATA');
  });
});
