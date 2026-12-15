import { readFile } from 'node:fs/promises';
import { PRESENCE_FILE } from './paths';

/** Presence states the collector writes (mirrors the domain PresenceState). */
type PresenceState = 'available' | 'unavailable' | 'composing' | 'recording' | 'paused';

interface PresenceEntry {
  chatJid: string;
  participant: string;
  state: PresenceState;
  lastSeen: number | null;
  /** epoch ms of when the collector observed this state. */
  updatedAt: number;
}

interface PresenceSidecar {
  version: number;
  updatedAt: string;
  presences: Record<string, PresenceEntry>;
}

/**
 * "Typing" and "online" are alive for moments. If the last update is older than
 * this, we stop showing them as active (WhatsApp stops sending presence
 * when the app closes). `lastSeen` remains valid as "last seen".
 */
const TYPING_TTL_MS = 12_000; // composing/recording disappear quickly
const ONLINE_TTL_MS = 40_000; // "available" without an update becomes offline

/** Presence state resolved for the UI (with staleness already applied). */
export interface PresenceView {
  /** 'typing' (typing) · 'recording' (recording audio) · 'online' · 'offline'. */
  status: 'typing' | 'recording' | 'online' | 'offline';
  /** "Last seen" in epoch ms, when known; otherwise null. */
  lastSeen: number | null;
  /** Number of whoever is typing/online (in the group, the participant); null if the collector did not say. */
  participante: string | null;
}

/**
 * Reads the presence sidecar and resolves the CURRENT presence of a conversation (slug).
 * Tolerates a missing file (old/offline collector) and applies a TTL so as not to
 * show a stuck "typing…". Returns null when there is nothing useful to show.
 */
export async function readPresence(slug: string): Promise<PresenceView | null> {
  let entry: PresenceEntry | undefined;
  try {
    const raw = await readFile(PRESENCE_FILE, 'utf8');
    const data = JSON.parse(raw) as PresenceSidecar;
    entry = data?.presences?.[slug];
  } catch {
    return null; // no sidecar or invalid JSON → no presence
  }
  if (!entry) return null;

  const age = Date.now() - (entry.updatedAt ?? 0);
  const lastSeen = typeof entry.lastSeen === 'number' ? entry.lastSeen : null;
  const participante = (entry.participant ?? '').split('@')[0]?.split(':')[0] || null;

  if ((entry.state === 'composing' || entry.state === 'recording') && age < TYPING_TTL_MS) {
    return { status: entry.state === 'recording' ? 'recording' : 'typing', lastSeen, participante };
  }
  if (entry.state === 'available' && age < ONLINE_TTL_MS) {
    return { status: 'online', lastSeen, participante };
  }
  // Offline / paused / expired states: only worth it if we know the lastSeen.
  if (lastSeen) return { status: 'offline', lastSeen, participante };
  return null;
}
