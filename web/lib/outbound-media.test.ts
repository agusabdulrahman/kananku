import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';

beforeEach(() => {
  vi.resetModules();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('resolveOutboundMedia — materializes bytes or reuses path', () => {
  it('writes the bytes to a temp inside DATA_DIR and returns the path', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    const bytes = Buffer.from('imagem-fake-do-operador');
    const { resolveOutboundMedia } = await import('./outbound-media');
    const { abs, tmp } = await resolveOutboundMedia({ bytes });
    expect(abs.startsWith(dataDir + sep)).toBe(true);
    expect(tmp).toBe(abs);
    expect((await readFile(abs))).toEqual(bytes);
  });

  it('reuses resident media (absolute or relative to DATA_DIR) without creating a temp', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    await mkdir(join(dataDir, 'grupo-a', 'image'), { recursive: true });
    const file = join(dataDir, 'grupo-a', 'image', 'ja-existe.jpg');
    await writeFile(file, Buffer.from('x'));
    const { resolveOutboundMedia } = await import('./outbound-media');
    expect(await resolveOutboundMedia({ path: file })).toEqual({ abs: file, tmp: null });
    expect(await resolveOutboundMedia({ path: 'grupo-a/image/ja-existe.jpg' })).toEqual({ abs: file, tmp: null });
  });

  it('refuses a path that is not chat media, even if it exists', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    await writeFile(join(dataDir, 'api-tokens.json'), '[]');
    const { resolveOutboundMedia } = await import('./outbound-media');
    await expect(resolveOutboundMedia({ path: join(dataDir, 'api-tokens.json') })).rejects.toThrow(/not a chat media/);
    await expect(resolveOutboundMedia({ path: '/etc/hosts' })).rejects.toThrow(/not a chat media/);
  });

  it('throws "file not found" when the path does not exist', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    const { resolveOutboundMedia } = await import('./outbound-media');
    await expect(resolveOutboundMedia({ path: 'grupo-a/image/nada.jpg' })).rejects.toThrow(/not found/);
  });

  it('throws when neither path nor dataBase64 comes', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    const { resolveOutboundMedia } = await import('./outbound-media');
    await expect(resolveOutboundMedia({})).rejects.toThrow();
  });

  it('does not let the temp escape DATA_DIR (stays under .tmp-outbound)', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    const { resolveOutboundMedia } = await import('./outbound-media');
    const { abs } = await resolveOutboundMedia({ bytes: Buffer.from('a') });
    expect(abs).toContain(`${sep}.tmp-outbound${sep}`);
    expect(existsSync(abs)).toBe(true);
  });
});
