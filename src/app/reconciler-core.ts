/**
 * Pure core of the reconciler: history-gap detection and scheduling.
 * No I/O — the Reconciler (with socket/disk) consumes these functions.
 */

/** Minimal slice of a messages.jsonl record used in detection. */
export interface RegistroTail {
  id: string;
  timestampMs: number;
  fromMe: boolean;
  sender: string;
}

export type Buraco =
  | { tipo: 'sem_ancora' }
  | { tipo: 'com_ancora'; ancora: RegistroTail };

/** Differences smaller than this are not a gap (clock skew, delayed delivery). */
const MARGEM_MS = 5 * 60_000;
/** Jump between consecutive tail messages that characterizes a gap in the middle. */
const SALTO_MS = 6 * 60 * 60_000;

/**
 * Detects a history gap in a chat from the jsonl tail and the last
 * known activity (WhatsApp's `conversationTimestamp`, in seconds).
 *
 * - `com_ancora`: there is a local message AFTER the gap → history can be requested
 *   backwards from it (fetchMessageHistory).
 * - `sem_ancora`: the gap is at the end (WhatsApp knows activity newer than
 *   everything we have) → it only resolves when a live msg arrives to anchor it.
 */
export function detectarBuraco(
  tail: RegistroTail[],
  lastActivityS: number | null,
  agoraMs: number,
): Buraco | null {
  // 1) Jump in the middle of the tail → anchor = first message after the jump.
  for (let i = tail.length - 1; i > 0; i--) {
    const antes = tail[i - 1];
    const depois = tail[i];
    if (antes && depois && depois.timestampMs - antes.timestampMs > SALTO_MS) {
      return { tipo: 'com_ancora', ancora: depois };
    }
  }

  // 2) Known activity newer than the last local one → gap at the end.
  if (lastActivityS !== null) {
    const ultimaLocalMs = tail.at(-1)?.timestampMs ?? 0;
    if (lastActivityS * 1000 - ultimaLocalMs > MARGEM_MS) {
      return { tipo: 'sem_ancora' };
    }
  }

  void agoraMs; // reserved for future heuristics (e.g. maximum tail age)
  return null;
}

/** Next run of the loop: `intervaloMin` ahead, floor of 1 minute. */
export function proximaExecucaoMs(agoraMs: number, intervaloMin: number): number {
  const min = Math.max(1, intervaloMin);
  return agoraMs + min * 60_000;
}

const DIA_MS = 24 * 60 * 60_000;
/** Only fetches a contact photo for a chat with recent activity. */
const AVATAR_ATIVIDADE_MAX_MS = 30 * DIA_MS;
/** A photo fetched less than this ago is not renewed. */
const AVATAR_FRESCO_MS = 7 * DIA_MS;

/**
 * Decides whether it is worth fetching a contact's profile photo: active chat (message
 * in the last 30 days) and avatar missing or older than 7 days. Avoids spending
 * calls on dead history and re-fetching all the time.
 */
export function precisaAvatar(
  mtimeMsgsMs: number,
  mtimeAvatarMs: number | null,
  agoraMs: number,
): boolean {
  if (agoraMs - mtimeMsgsMs > AVATAR_ATIVIDADE_MAX_MS) return false;
  if (mtimeAvatarMs === null) return true;
  return agoraMs - mtimeAvatarMs > AVATAR_FRESCO_MS;
}
