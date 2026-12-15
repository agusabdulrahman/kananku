import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeJsonAtomic } from './json-store';
import { DATA_DIR } from './paths';

/**
 * Checkpoint of the AGENT (the Claude/Codex that consumes the MCP): up to when it has already seen
 * the messages of each chat. Separate from the triage `lastSeen`, which is the last
 * visit through the PANEL — they are different consumers and must not collide.
 *
 * `slug -> ISO timestamp of the last message already delivered to the agent via `novidades`.
 */
const AGENT_SEEN_FILE = join(DATA_DIR, '.agent-seen.json');

export async function readAgentSeen(): Promise<Record<string, string>> {
  try {
    const parsed = JSON.parse(await readFile(AGENT_SEEN_FILE, 'utf8')) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [slug, ts] of Object.entries(parsed)) {
      if (typeof ts === 'string') out[slug] = ts;
    }
    return out;
  } catch {
    return {};
  }
}

/** Applies several checkpoint advances at once (merge over the current state). */
export async function setAgentSeenMany(updates: Record<string, string>): Promise<void> {
  if (Object.keys(updates).length === 0) return;
  const current = await readAgentSeen();
  await writeJsonAtomic(AGENT_SEEN_FILE, { ...current, ...updates });
}
