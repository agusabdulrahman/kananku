/** Quiet time after the last message of a chat before the AI answers (lets a burst of messages close). */
export const SETTLE_MS = 15_000;
/** A message nobody answered for this long is left for the operator. */
export const MAX_AGE_MS = 30 * 60_000;
export const MAX_ATTEMPTS = 3;
export const RETRY_AFTER_MS = 60_000;

/** `5511999@s.whatsapp.net`, `5511999:12@s.whatsapp.net` and `123@lid` → the part before `:`/`@`. */
export function userPart(jid: string): string {
  return jid.split('@')[0]?.split(':')[0] ?? '';
}

export type Addressed = 'dm' | 'mention' | 'reply';

/**
 * Is this message meant for the AI? A DM always is; in a group only when the account is tagged
 * (@) or its own message is quoted. Anything else in a group is the people talking among themselves.
 * `selfJids` are the account's phone JID and LID (a tag can use either).
 */
export function addressedToMe(
  msg: { isDirect: boolean; mentionedJids?: string[] | undefined; quotedSender: string | null },
  selfJids: string[],
): Addressed | null {
  if (msg.isDirect) return 'dm';
  const mine = new Set(selfJids.map(userPart).filter(Boolean));
  if (!mine.size) return null;
  if (msg.mentionedJids?.some((j) => mine.has(userPart(j)))) return 'mention';
  if (msg.quotedSender && mine.has(userPart(msg.quotedSender))) return 'reply';
  return null;
}

/** What waits for its quiet time, per chat. Only the newest message addressed to the AI matters. */
export interface Pending {
  slug: string;
  chatName: string;
  messageId: string;
  addressed: Addressed;
  /** When the first addressed message of this wait arrived (age limit). */
  firstAt: number;
  /** Last message of any kind in the chat: the wait ends SETTLE_MS after it. */
  lastAt: number;
  attempts: number;
}

export function ready(p: Pending, now: number): boolean {
  return now - p.lastAt >= SETTLE_MS;
}

export function expired(p: Pending, now: number): boolean {
  return now - p.firstAt > MAX_AGE_MS;
}
