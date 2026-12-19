import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// DATA_DIR is resolved when ./paths loads, from WAC_DATA_DIR. That is why
// we set the env and only then import ./links dynamically, so the central index
// cai num tmp, nunca no data/ real.
let tmp: string;
let mod: typeof import('./links');

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wa-links-'));
  await mkdir(join(tmp, 'data'), { recursive: true });
  process.env.WAC_DATA_DIR = join(tmp, 'data');
  mod = await import('./links');
});

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

/** Creates a "client repo" directory inside tmp and returns the path. */
async function makeRepo(name: string): Promise<string> {
  const dir = join(tmp, name);
  await mkdir(dir, { recursive: true });
  return dir;
}

describe('central index (links.json)', () => {
  it('readLinks empty returns {}', async () => {
    expect(await mod.readLinks()).toEqual({});
  });

  it('writeLink + readLinks round-trips and is idempotent', async () => {
    const repo = await makeRepo('repo-a');
    const entry = { repoPath: repo, cliente: 'Cliente A', tipo: 'projeto' as const, notas: 'x' };
    await mod.writeLink('grupo-a', entry);
    await mod.writeClientFiles('grupo-a', entry); // just to avoid leaving an orphan repoPath
    expect((await mod.readLinks())['grupo-a']).toEqual(entry);

    await mod.writeLink('grupo-a', entry);
    expect(Object.keys(await mod.readLinks())).toEqual(['grupo-a']);
  });

  it('removeLink removes from the index without affecting the others', async () => {
    const repo = await makeRepo('repo-b');
    const entry = { repoPath: repo, cliente: 'B', tipo: 'dm' as const, notas: '' };
    await mod.writeClientFiles('dm-99', entry);
    await mod.writeLink('dm-99', entry);
    await mod.removeLink('grupo-a');
    const links = await mod.readLinks();
    expect(links['grupo-a']).toBeUndefined();
    expect(links['dm-99']).toEqual(entry);
  });
});

describe('client repo side', () => {
  it('writes .claude/whatsapp.json with grupo=slug', async () => {
    const repo = await makeRepo('repo-c');
    await mod.writeClientFiles('dm-123', {
      repoPath: repo,
      cliente: 'Faanz',
      tipo: 'dm',
      notas: 'app iOS',
    });
    const raw = JSON.parse(await readFile(join(repo, '.claude', 'whatsapp.json'), 'utf8'));
    expect(raw).toEqual({ grupo: 'dm-123', cliente: 'Faanz', tipo: 'dm', notas: 'app iOS' });
  });

  it('injects the block into CLAUDE.md preserving the content and without duplicating', async () => {
    const repo = await makeRepo('repo-d');
    await writeFile(join(repo, 'CLAUDE.md'), '# Projeto D\n\ninstruções existentes\n', 'utf8');

    await mod.writeClientFiles('dm-1', { repoPath: repo, cliente: 'D', tipo: 'dm', notas: '' });
    let md = await readFile(join(repo, 'CLAUDE.md'), 'utf8');
    expect(md).toContain('# Projeto D');
    expect(md).toContain('instruções existentes');
    expect(md).toContain('dm-1');
    expect(md.match(/wa-link:start/g)).toHaveLength(1);

    // Re-linking (another slug) upserts: still a single block, with the new slug.
    await mod.writeClientFiles('dm-2', { repoPath: repo, cliente: 'D', tipo: 'dm', notas: '' });
    md = await readFile(join(repo, 'CLAUDE.md'), 'utf8');
    expect(md.match(/wa-link:start/g)).toHaveLength(1);
    expect(md).toContain('dm-2');
    expect(md).not.toContain('dm-1');
    expect(md).toContain('instruções existentes');
  });

  it('creates CLAUDE.md from scratch when it does not exist', async () => {
    const repo = await makeRepo('repo-e');
    await mod.writeClientFiles('grupo-x', { repoPath: repo, cliente: 'E', tipo: 'grupo', notas: '' });
    const md = await readFile(join(repo, 'CLAUDE.md'), 'utf8');
    expect(md).toContain('wa-link:start');
    expect(md).toContain('grupo-x');
  });

  it('rejects a relative or nonexistent repoPath', async () => {
    await expect(
      mod.writeClientFiles('s', { repoPath: 'relativo/x', cliente: '', tipo: 'projeto', notas: '' }),
    ).rejects.toThrow(/absoluto/);
    await expect(
      mod.writeClientFiles('s', {
        repoPath: join(tmp, 'nao-existe'),
        cliente: '',
        tipo: 'projeto',
        notas: '',
      }),
    ).rejects.toThrow(/does not exist/);
  });
});

// ── indexing without touching the client repo ─────────────────────────────────────
// The panel runs in the cloud: the operator's repo does not exist on the container's
// filesystem. Indexing the link cannot depend on writing to that repo.
describe('writeClientFiles vs index', () => {
  it('refuses a repoPath that does not exist on this server', async () => {
    const { writeClientFiles } = await import('./links');
    await expect(
      writeClientFiles('acme', {
        repoPath: '/caminho/que/nao/existe/aqui',
        cliente: 'Acme',
        tipo: 'projeto',
        notas: '',
      }),
    ).rejects.toThrow(/does not exist/);
  });

  it('writes the files when the repo really exists', async () => {
    const { writeClientFiles } = await import('./links');
    const repo = await mkdtemp(join(tmpdir(), 'wac-repo-'));
    await writeClientFiles('acme-chat', {
      repoPath: repo,
      cliente: 'Acme',
      tipo: 'grupo',
      notas: 'teste',
    });
    const cfg = JSON.parse(await readFile(join(repo, '.claude/whatsapp.json'), 'utf8'));
    expect(cfg.grupo).toBe('acme-chat');
    expect(await readFile(join(repo, 'CLAUDE.md'), 'utf8')).toContain('acme-chat');
  });
});

// ── link to a GitHub repository ───────────────────────────────────────────
// The triage agent that runs on GitHub needs to know owner/repo (to open
// issues) and brainDir (to find the project's Claude Code memory).
describe('githubValido', () => {
  it('accepts owner/repo with dot, hyphen and underscore', () => {
    expect(mod.githubValido('Org-Exemplo/app-exemplo')).toBe(true);
    expect(mod.githubValido('org/repo.name_x')).toBe(true);
  });
  it('refuses a url, an extra slash and empty', () => {
    expect(mod.githubValido('https://github.com/o/r')).toBe(false);
    expect(mod.githubValido('o/r/x')).toBe(false);
    expect(mod.githubValido('')).toBe(false);
  });
});

describe('brainDirDe', () => {
  it('replaces everything that is not a letter, digit or hyphen with a hyphen (Claude Code encoding)', () => {
    expect(mod.brainDirDe('/Users/x/projetos/cliente_x')).toBe('-Users-x-projetos-cliente-x');
    expect(mod.brainDirDe('/a/b.c')).toBe('-a-b-c');
  });
});

describe('writeLink / readLinks with github', () => {
  it('preserves github and brainDir on read and ignores an invalid github', async () => {
    await mod.writeLink('g1', {
      repoPath: '/Users/x/p/g1', cliente: 'G1', tipo: 'grupo', notas: '',
      github: 'org/g1', brainDir: '-Users-x-p-g1',
    });
    await mod.writeLink('g2', {
      repoPath: '/Users/x/p/g2', cliente: 'G2', tipo: 'grupo', notas: '',
      github: 'nao-e-um-repo',
    });
    const links = await mod.readLinks();
    expect(links.g1?.github).toBe('org/g1');
    expect(links.g1?.brainDir).toBe('-Users-x-p-g1');
    expect(links.g2?.github).toBeUndefined();
  });
});

// ── mesclarLink: POST must not erase github/brainDir by omission ──────────
// The /api/links route receives a partial body on each edit (e.g. only changing the
// notes). Without this rule, resending the form without the github field would erase the
// link to the repository, and with it the triage agent, which depends on it.
describe('mesclarLink', () => {
  it('a new one without github keeps the old github', () => {
    const existente = { repoPath: '/r', cliente: 'C', tipo: 'grupo' as const, notas: '', github: 'org/repo' };
    const novo = { repoPath: '/r', cliente: 'C', tipo: 'grupo' as const, notas: 'nota nova' };
    const resultado = mod.mesclarLink(existente, novo, false);
    expect(resultado.github).toBe('org/repo');
    expect(resultado.notas).toBe('nota nova');
  });

  it('github informado substitui o antigo', () => {
    const existente = { repoPath: '/r', cliente: 'C', tipo: 'grupo' as const, notas: '', github: 'org/repo-velho' };
    const novo = { repoPath: '/r', cliente: 'C', tipo: 'grupo' as const, notas: '', github: 'org/repo-novo' };
    const resultado = mod.mesclarLink(existente, novo, true);
    expect(resultado.github).toBe('org/repo-novo');
  });

  it('the same repoPath keeps the existing brainDir (does not recompute)', () => {
    const existente = {
      repoPath: '/r', cliente: 'C', tipo: 'grupo' as const, notas: '', brainDir: '-brain-manual',
    };
    const novo = { repoPath: '/r', cliente: 'C', tipo: 'grupo' as const, notas: '' };
    const resultado = mod.mesclarLink(existente, novo, false);
    expect(resultado.brainDir).toBe('-brain-manual');
  });

  it('repoPath diferente recomputa o brainDir', () => {
    const existente = {
      repoPath: '/velho', cliente: 'C', tipo: 'grupo' as const, notas: '', brainDir: '-velho',
    };
    const novo = { repoPath: '/novo/caminho', cliente: 'C', tipo: 'grupo' as const, notas: '' };
    const resultado = mod.mesclarLink(existente, novo, false);
    expect(resultado.brainDir).toBe(mod.brainDirDe('/novo/caminho'));
  });

  it('with no existing one computes the brainDir from the new one\'s repoPath', () => {
    const novo = { repoPath: '/a/b', cliente: 'C', tipo: 'grupo' as const, notas: '' };
    const resultado = mod.mesclarLink(undefined, novo, false);
    expect(resultado.brainDir).toBe(mod.brainDirDe('/a/b'));
    expect(resultado.github).toBeUndefined();
  });
});
