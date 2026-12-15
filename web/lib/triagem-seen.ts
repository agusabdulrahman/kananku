import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeJsonAtomic } from './json-store';
import { DATA_DIR } from './paths';

/**
 * Checkpoint of the TRIAGE agent (the worker that runs on GitHub): up to when it
 * has processed each chat. Separate from `.agent-seen.json`, which belongs to the
 * operator in an interactive session — different consumers must not collide.
 */
const TRIAGEM_SEEN_FILE = join(DATA_DIR, '.triagem-seen.json');

export async function readTriagemSeen(): Promise<Record<string, string>> {
  try {
    const parsed = JSON.parse(await readFile(TRIAGEM_SEEN_FILE, 'utf8')) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [slug, ts] of Object.entries(parsed)) {
      if (typeof ts === 'string') out[slug] = ts;
    }
    return out;
  } catch {
    return {};
  }
}

/** Advances the chat checkpoint. Never goes backwards: returns false if `ate` is not newer. */
export async function avancarTriagemSeen(slug: string, ate: string): Promise<boolean> {
  if (Number.isNaN(Date.parse(ate))) throw new Error('ate deve ser um timestamp ISO');
  const atual = await readTriagemSeen();
  const anterior = atual[slug];
  if (anterior && anterior >= ate) return false;
  await writeJsonAtomic(TRIAGEM_SEEN_FILE, { ...atual, [slug]: ate });
  return true;
}
