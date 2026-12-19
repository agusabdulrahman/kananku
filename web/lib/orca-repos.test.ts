import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// O mapa mora em DATA_DIR (resolvido no import de ./paths): fixa o env antes de importar.
let tmp: string;
let mod: typeof import('./orca-repos');

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wa-orca-repos-'));
  process.env.WAC_DATA_DIR = join(tmp, 'data');
  mod = await import('./orca-repos');
});

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe('orca-repos', () => {
  it('with no file, returns a copy of the seed (without sharing a reference)', async () => {
    const mapa = await mod.readOrcaRepos();
    expect(mapa).toEqual(mod.ORCA_REPOS_PADRAO);
    mapa['x'] = ['y'];
    expect(mod.ORCA_REPOS_PADRAO['x']).toBeUndefined();
  });

  it('linking writes the file and puts the new folder first, without duplicating', async () => {
    const m1 = await mod.vincularRepoOrca('grupo-teste', 'pasta-a');
    expect(m1['grupo-teste']).toEqual(['pasta-a']);

    const m2 = await mod.vincularRepoOrca('grupo-teste', 'pasta-b');
    expect(m2['grupo-teste']).toEqual(['pasta-b', 'pasta-a']);

    // same folder with different case = same folder
    const m3 = await mod.vincularRepoOrca('grupo-teste', 'PASTA-A');
    expect(m3['grupo-teste']).toEqual(['PASTA-A', 'pasta-b']);

    const disco = JSON.parse(await readFile(join(tmp, 'data', 'orca-repos.json'), 'utf8'));
    expect(disco['grupo-teste']).toEqual(['PASTA-A', 'pasta-b']);
  });

  it('unlinking one folder keeps the others; the last one deletes the slug', async () => {
    const m1 = await mod.desvincularRepoOrca('grupo-teste', 'pasta-b');
    expect(m1['grupo-teste']).toEqual(['PASTA-A']);

    const m2 = await mod.desvincularRepoOrca('grupo-teste', 'pasta-a');
    expect(m2['grupo-teste']).toBeUndefined();

    // nonexistent slug is a no-op
    const m3 = await mod.desvincularRepoOrca('nao-existe', 'z');
    expect(m3['nao-existe']).toBeUndefined();
  });

  it('unlinking without a folder deletes the whole link', async () => {
    await mod.vincularRepoOrca('outro', 'a');
    await mod.vincularRepoOrca('outro', 'b');
    const m = await mod.desvincularRepoOrca('outro');
    expect(m['outro']).toBeUndefined();
  });

  it('refuses an empty slug or folder', async () => {
    await expect(mod.vincularRepoOrca('', 'a')).rejects.toThrow();
    await expect(mod.vincularRepoOrca('s', '  ')).rejects.toThrow();
    await expect(mod.desvincularRepoOrca(' ')).rejects.toThrow();
  });

  it('a corrupted file falls back to the seed; sync only writes when it changes', async () => {
    await writeFile(join(tmp, 'data', 'orca-repos.json'), '{not json', 'utf8');
    expect(await mod.readOrcaRepos()).toEqual(mod.ORCA_REPOS_PADRAO);

    expect(await mod.syncOrcaReposFromSnapshot({ a: ['1'], b: ['2', '', 3] })).toBe(true);
    expect(await mod.readOrcaRepos()).toEqual({ a: ['1'], b: ['2'] });
    expect(await mod.syncOrcaReposFromSnapshot({ a: ['1'], b: ['2'] })).toBe(false);
    expect(await mod.syncOrcaReposFromSnapshot(null)).toBe(false);
    expect(await mod.syncOrcaReposFromSnapshot(['lista'])).toBe(false);
  });
});
