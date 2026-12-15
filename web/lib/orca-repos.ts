import { readFile } from 'node:fs/promises';
import { writeJsonAtomic } from './json-store';
import { safeDataPath } from './paths';

/**
 * Chat slug map -> folder names (worktree basename or repo name in Orca).
 * Lives in `DATA_DIR/orca-repos.json` and is editable through the office UI; the source of
 * truth is the machine that runs Orca (the relay carries the map in the snapshot to the cloud).
 */
export type OrcaReposMap = Record<string, string[]>;

export const ORCA_REPOS_FILE = () => safeDataPath('orca-repos.json');

/** Seed used when the file does not exist yet: empty, each installation links its own. */
export const ORCA_REPOS_PADRAO: OrcaReposMap = {};

function normalizarMapa(raw: unknown): OrcaReposMap | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: OrcaReposMap = {};
  for (const [slug, pastas] of Object.entries(raw as Record<string, unknown>)) {
    if (!slug.trim() || !Array.isArray(pastas)) continue;
    const limpas = pastas
      .filter((p): p is string => typeof p === 'string')
      .map((p) => p.trim())
      .filter(Boolean);
    out[slug] = [...new Set(limpas)];
  }
  return out;
}

/** Reads the map; with no file (or an invalid one) returns a copy of the seed. */
export async function readOrcaRepos(): Promise<OrcaReposMap> {
  try {
    const raw = await readFile(ORCA_REPOS_FILE(), 'utf8');
    const parsed = normalizarMapa(JSON.parse(raw));
    if (parsed) return parsed;
  } catch {
    // file does not exist yet or is corrupted: seed
  }
  return structuredClone(ORCA_REPOS_PADRAO);
}

export async function saveOrcaRepos(mapa: OrcaReposMap): Promise<void> {
  await writeJsonAtomic(ORCA_REPOS_FILE(), normalizarMapa(mapa) ?? {});
}

/** Replaces the local map with the one from the snapshot, only when the content changed. */
export async function syncOrcaReposFromSnapshot(mapa: unknown): Promise<boolean> {
  const novo = normalizarMapa(mapa);
  if (!novo) return false;
  const atual = await readOrcaRepos();
  if (JSON.stringify(atual) === JSON.stringify(novo)) return false;
  await saveOrcaRepos(novo);
  return true;
}

/** Adds `folder` to the slug (idempotent; the new folder becomes the first candidate). */
export async function vincularRepoOrca(slug: string, folder: string): Promise<OrcaReposMap> {
  const s = slug.trim();
  const f = folder.trim();
  if (!s) throw new Error('slug obrigatório');
  if (!f) throw new Error('pasta do worktree obrigatória');
  const mapa = await readOrcaRepos();
  const atual = (mapa[s] ?? []).filter((p) => p.toLowerCase() !== f.toLowerCase());
  mapa[s] = [f, ...atual];
  await saveOrcaRepos(mapa);
  return mapa;
}

/** Removes `folder` from the slug; without `folder`, deletes the whole link. A slug with no folders disappears from the map. */
export async function desvincularRepoOrca(slug: string, folder?: string): Promise<OrcaReposMap> {
  const s = slug.trim();
  if (!s) throw new Error('slug obrigatório');
  const mapa = await readOrcaRepos();
  if (!(s in mapa)) return mapa;
  const f = folder?.trim();
  const restantes = f ? mapa[s].filter((p) => p.toLowerCase() !== f.toLowerCase()) : [];
  if (restantes.length > 0) mapa[s] = restantes;
  else delete mapa[s];
  await saveOrcaRepos(mapa);
  return mapa;
}
