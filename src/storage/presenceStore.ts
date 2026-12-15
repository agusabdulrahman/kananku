import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { PresenceState } from '../core/message.js';

/**
 * Volatile PRESENCE sidecar, persisted as JSON in `<DATA_DIR>/.presence.json`.
 * Presence is ephemeral (typing/online/last seen), so there is NO history:
 * the file is atomically overwritten (tmp + rename) with the CURRENT state of each
 * conversation. Keyed by `conversationSlug`, the same key the panel uses to
 * open a chat (`/g/<slug>`), so `/api/presence?slug=` resolves directly.
 *
 * Fault tolerant: nothing here may take the collector down (fire-and-forget).
 */

const SIDECAR_NAME = '.presence.json';

/** One presence entry per conversation (most recent state). */
export interface PresenceEntry {
  /** Chat JID (DM = contact; group = group jid). */
  chatJid: string;
  /** Participant whose presence is reflected (in a group, the last active one). */
  participant: string;
  /** Estado atual. */
  state: PresenceState;
  /** "Last seen" in ms epoch, when known; otherwise null. */
  lastSeen: number | null;
  /** When we observed this state (ms epoch), the basis for staleness in the panel. */
  updatedAt: number;
}

/** Format of the `.presence.json` file. */
export interface PresenceSidecar {
  version: 1;
  updatedAt: string;
  /** conversationSlug -> current presence. */
  presences: Record<string, PresenceEntry>;
}

/**
 * Accumulates per-conversation presence in memory and persists it atomically to disk
 * (debounced). Kept light: presence arrives in bursts, so we batch flushes.
 */
export class PresenceStore {
  private readonly path: string;
  private readonly bySlug = new Map<string, PresenceEntry>();
  private dirty = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(dataDir: string) {
    this.path = join(dataDir, SIDECAR_NAME);
  }

  /**
   * Records the CURRENT presence state of a conversation (overwrites the previous one).
   * `state: 'unavailable'` is still written (becomes "last seen"/offline in the
   * panel): we do not remove the entry, only mark it.
   */
  set(entry: {
    conversationSlug: string;
    chatJid: string;
    participant: string;
    state: PresenceState;
    lastSeen: number | null;
    timestamp: number;
  }): void {
    const prev = this.bySlug.get(entry.conversationSlug);
    this.bySlug.set(entry.conversationSlug, {
      chatJid: entry.chatJid,
      participant: entry.participant,
      state: entry.state,
      // Keeps the last known lastSeen when the update does not bring a new one.
      lastSeen: entry.lastSeen ?? prev?.lastSeen ?? null,
      updatedAt: entry.timestamp,
    });
    this.scheduleFlush();
  }

  private snapshot(): PresenceSidecar {
    const presences: Record<string, PresenceEntry> = {};
    for (const [slug, entry] of this.bySlug) presences[slug] = entry;
    return { version: 1, updatedAt: new Date().toISOString(), presences };
  }

  private scheduleFlush(): void {
    this.dirty = true;
    if (this.flushTimer) return;
    // Short debounce: presence arrives in bursts (composing→paused→available).
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, 400);
  }

  /** Writes the sidecar atomically (tmp + rename) if there are changes. */
  async flush(): Promise<void> {
    if (!this.dirty) return;
    this.dirty = false;
    try {
      await mkdir(dirname(this.path), { recursive: true });
      const tmp = `${this.path}.${process.pid}.tmp`;
      await writeFile(tmp, `${JSON.stringify(this.snapshot(), null, 2)}\n`, 'utf8');
      await rename(tmp, this.path);
    } catch {
      // A write failure must not take the collector down; it retries on the next flush.
      this.dirty = true;
    }
  }
}
