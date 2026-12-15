import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * Server-side poll registry, persisted as a JSON sidecar in
 * `<DATA_DIR>/.polls.json`. It is the ONLY copy of the poll's `messageSecret`: without
 * it, `decryptPollVote` cannot decrypt votes. That is why the secret stays HERE and
 * never in the per-group `polls.jsonl` (which the panel reads/exposes): this dotfile is not
 * served by the panel API.
 *
 * Keyed by the creation message id (`pollMsgId`), which the vote references
 * via `pollCreationMessageKey.id`. Survives restarts: votes arriving after
 * reconnecting still find the secret here.
 */

/** A known poll (what vote tallying needs). */
export interface PollEntry {
  /** JID of whoever created the poll (author of the creation key). */
  creatorJid: string;
  /** `messageSecret` (32 bytes) in base64: the votes' decryption key. */
  secretB64: string;
  /** hash sha256(optionName) -> option name (to map the decrypted vote). */
  options: Record<string, string>;
}

interface PollSidecar {
  version: 1;
  updatedAt: string;
  polls: Record<string, PollEntry>;
}

const SIDECAR_NAME = '.polls.json';

/**
 * Accumulates the poll map in memory and persists it atomically. Fault tolerant:
 * nothing here may take the collector down (fire-and-forget at the caller).
 */
export class PollStore {
  private readonly path: string;
  private readonly polls = new Map<string, PollEntry>();
  private dirty = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(dataDir: string) {
    this.path = join(dataDir, SIDECAR_NAME);
  }

  /** Loads the existing sidecar (if any): polls from previous runs. */
  async load(): Promise<void> {
    try {
      const raw = await readFile(this.path, 'utf8');
      const data = JSON.parse(raw) as PollSidecar;
      for (const [id, entry] of Object.entries(data?.polls ?? {})) {
        if (entry?.secretB64 && entry?.creatorJid) this.polls.set(id, entry);
      }
    } catch {
      // No sidecar yet: starts empty.
    }
  }

  /** Registers (or updates) a known poll. Idempotent by pollMsgId. */
  set(pollMsgId: string, entry: PollEntry): void {
    if (!pollMsgId || !entry.secretB64 || !entry.creatorJid) return;
    this.polls.set(pollMsgId, entry);
    this.scheduleFlush();
  }

  /** Retrieves what tallying needs for a vote, or undefined if unknown. */
  get(pollMsgId: string): PollEntry | undefined {
    return this.polls.get(pollMsgId);
  }

  private scheduleFlush(): void {
    this.dirty = true;
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, 500);
  }

  /** Writes the sidecar atomically (tmp + rename) if there are changes. */
  async flush(): Promise<void> {
    if (!this.dirty) return;
    this.dirty = false;
    try {
      await mkdir(dirname(this.path), { recursive: true });
      const polls: Record<string, PollEntry> = {};
      for (const [id, entry] of this.polls) polls[id] = entry;
      const snapshot: PollSidecar = { version: 1, updatedAt: new Date().toISOString(), polls };
      const tmp = `${this.path}.${process.pid}.tmp`;
      await writeFile(tmp, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
      await rename(tmp, this.path);
    } catch {
      this.dirty = true;
    }
  }
}
