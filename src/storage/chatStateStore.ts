import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * Volatile CHAT STATE sidecar, persisted as JSON in `<DATA_DIR>/.chats.json`.
 * Reflects what the operator sets on the phone: pinned, muted,
 * archived and marked as unread (markedAsUnread).
 *
 * It is current state, not history: the file is atomically overwritten (tmp + rename)
 * with the latest data of each conversation. Keyed by `conversationSlug`,
 * the same key as `/g/<slug>` in the panel.
 *
 * Fault tolerant: nothing here may take the collector down.
 */

const SIDECAR_NAME = '.chats.json';

/** State flags of a chat. */
export interface ChatStateEntry {
  /** true if the chat is pinned to the top (pinned != null && pinned !== 0). */
  pinned: boolean;
  /** unix timestamp (seconds) of the pin, useful to order pinned chats among themselves. */
  pinnedAt: number | null;
  /** true if notifications are muted (muteEndTime in the future or === 0). */
  muted: boolean;
  /** true if the chat is archived. */
  archived: boolean;
  /** true if manually marked as unread (markedAsUnread). */
  markedAsUnread: boolean;
  /** Last chat activity according to WhatsApp (conversationTimestamp, unix s). */
  lastActivity?: number | null;
}

/** Format of the `.chats.json` file. */
export interface ChatStateSidecar {
  version: 1;
  updatedAt: string;
  /** conversationSlug -> estado atual. */
  chats: Record<string, ChatStateEntry>;
}

/**
 * Accumulates each conversation's state in memory and persists it atomically to disk
 * (debounced). Mantido leve: chats.upsert/update chegam em rajada no boot.
 */
export class ChatStateStore {
  private readonly path: string;
  private readonly bySlug = new Map<string, ChatStateEntry>();
  private dirty = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(dataDir: string) {
    this.path = join(dataDir, SIDECAR_NAME);
  }

  /**
   * Registers or updates a chat's state. Optional fields: only the fields
   * present in the update are applied (partial merge = idempotent).
   */
  upsert(slug: string, update: Partial<ChatStateEntry>): void {
    const prev = this.bySlug.get(slug) ?? {
      pinned: false,
      pinnedAt: null,
      muted: false,
      archived: false,
      markedAsUnread: false,
      lastActivity: null,
    };
    this.bySlug.set(slug, { ...prev, ...update });
    this.scheduleFlush();
  }

  /** Current state of a chat (or undefined if never seen). */
  get(slug: string): ChatStateEntry | undefined {
    return this.bySlug.get(slug);
  }

  /** Removes the chat from the sidecar (chats.delete). */
  delete(slug: string): void {
    if (this.bySlug.delete(slug)) this.scheduleFlush();
  }

  private snapshot(): ChatStateSidecar {
    const chats: Record<string, ChatStateEntry> = {};
    for (const [slug, entry] of this.bySlug) chats[slug] = entry;
    return { version: 1, updatedAt: new Date().toISOString(), chats };
  }

  private scheduleFlush(): void {
    this.dirty = true;
    if (this.flushTimer) return;
    // Debounce: chats.upsert chega em rajada no boot (sync inicial).
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, 500);
  }

  /** Writes the sidecar atomically (tmp + rename) if there are pending changes. */
  async flush(): Promise<void> {
    if (!this.dirty) return;
    this.dirty = false;
    try {
      await mkdir(dirname(this.path), { recursive: true });
      const tmp = `${this.path}.${process.pid}.tmp`;
      await writeFile(tmp, `${JSON.stringify(this.snapshot(), null, 2)}\n`, 'utf8');
      await rename(tmp, this.path);
    } catch {
      // A write failure does not take the collector down; it retries on the next flush.
      this.dirty = true;
    }
  }
}
