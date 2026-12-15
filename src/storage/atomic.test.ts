import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeJsonAtomicNode } from './atomic.js';

describe('writeJsonAtomicNode', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'atomic-test-'));
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it('writes the JSON with a trailing newline', async () => {
    const path = join(dir, 'um.json');
    await writeJsonAtomicNode(path, { ok: true });
    expect(await readFile(path, 'utf8')).toBe('{\n  "ok": true\n}\n');
  });

  it('creates the parent directory when it does not exist', async () => {
    const path = join(dir, 'a', 'b', 'estado.json');
    await writeJsonAtomicNode(path, [1, 2, 3]);
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual([1, 2, 3]);
  });

  it('parallel writes in the same directory succeed and leave no .tmp', async () => {
    // Frozen clock: forces the worst case, all writes in the same millisecond.
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    const total = 50;
    const arquivos = Array.from({ length: total }, (_, i) => ({
      path: join(dir, `arquivo-${i}.json`),
      data: { indice: i, texto: `conteudo-${i}` },
    }));

    await Promise.all(arquivos.map((a) => writeJsonAtomicNode(a.path, a.data)));

    for (const a of arquivos) {
      expect(JSON.parse(await readFile(a.path, 'utf8'))).toEqual(a.data);
    }
    const nomes = await readdir(dir);
    expect(nomes.filter((n) => n.endsWith('.tmp'))).toEqual([]);
    expect(nomes).toHaveLength(total);
  });
});
