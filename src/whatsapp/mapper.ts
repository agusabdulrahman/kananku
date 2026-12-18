import { createHash } from 'node:crypto';
import type { proto, WACallEvent, WAMessage, WAMessageKey, WASocket } from 'baileys';
import { getContentType, normalizeMessageContent } from 'baileys';
import type {
  CallOutcome,
  InboundCall,
  InboundMessage,
  InboundPoll,
  InboundPresence,
  InboundReaction,
  MediaDescriptor,
  MessageType,
  PresenceState,
  ReceiptStatus,
} from '../core/message.js';
import { slugForGroup, slugify } from '../storage/paths.js';
import { buildMediaDescriptor } from './media.js';
import { origemDe } from './origem.js';

/** True if the JID is a 1:1 conversation (contact), not a group. */
export function isDirectJid(jid: string): boolean {
  return jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid');
}

/**
 * Stable slug of a DM, derived from the contact's JID (not from the pushName, which can
 * collide/change). The `dm-` prefix avoids collision with a group slug of the same name.
 */
export function directSlug(contactJid: string): string {
  const handle = contactJid.split('@')[0] ?? contactJid;
  return `dm-${slugify(handle)}`;
}

/**
 * Identity of the conversation (folder slug + readable name) from the remoteJid.
 * In a group: uses the known name (subject). In a DM: slug by JID, name = pushName.
 */
export function resolveConversation(
  remoteJid: string,
  knownGroupName: string,
  pushName: string | null | undefined,
): { isDirect: boolean; conversationSlug: string; groupName: string } {
  if (isDirectJid(remoteJid)) {
    const handle = remoteJid.split('@')[0] ?? remoteJid;
    return {
      isDirect: true,
      conversationSlug: directSlug(remoteJid),
      groupName: pushName?.trim() || handle,
    };
  }
  return {
    isDirect: false,
    conversationSlug: slugForGroup(remoteJid, knownGroupName),
    groupName: knownGroupName,
  };
}

/**
 * Converts a Baileys message into a domain InboundMessage.
 * Returns null for types that do not matter (reactions, polls, protocol...).
 */
export function mapMessage(
  wa: WAMessage,
  sock: WASocket,
  groupName: string,
): InboundMessage | null {
  const { key } = wa;
  if (!key.remoteJid || !key.id) return null;

  let content = normalizeMessageContent(wa.message);
  if (!content) return null;

  // A document with a caption comes wrapped in a wrapper.
  if (getContentType(content) === 'documentWithCaptionMessage') {
    content = content.documentWithCaptionMessage?.message ?? content;
  }

  const ctype = getContentType(content);
  if (!ctype) return null;

  let type: MessageType = 'text';
  let text = '';
  let media: MediaDescriptor | null = null;
  // Duration (video/audio) and pages (document) give the watch/read time used in latency.
  let duracao: number | null | undefined;
  let paginas: number | null | undefined;

  switch (ctype) {
    case 'conversation':
      text = content.conversation ?? '';
      break;
    case 'extendedTextMessage':
      text = content.extendedTextMessage?.text ?? '';
      break;
    case 'imageMessage':
      type = 'image';
      text = content.imageMessage?.caption ?? '';
      media = buildMediaDescriptor('image', content.imageMessage?.mimetype, null, wa, sock);
      break;
    case 'videoMessage': {
      // WhatsApp GIF = mp4 video with gifPlayback (no audio) → its own type.
      const isGif = content.videoMessage?.gifPlayback === true;
      type = isGif ? 'gif' : 'video';
      text = content.videoMessage?.caption ?? '';
      duracao = content.videoMessage?.seconds;
      media = buildMediaDescriptor(type, content.videoMessage?.mimetype, null, wa, sock);
      break;
    }
    case 'audioMessage':
      type = 'audio';
      duracao = content.audioMessage?.seconds;
      media = buildMediaDescriptor('audio', content.audioMessage?.mimetype, null, wa, sock);
      break;
    case 'documentMessage':
      type = 'document';
      text = content.documentMessage?.caption ?? '';
      paginas = content.documentMessage?.pageCount;
      media = buildMediaDescriptor(
        'document',
        content.documentMessage?.mimetype,
        content.documentMessage?.fileName,
        wa,
        sock,
      );
      break;
    case 'stickerMessage':
      type = 'sticker';
      media = buildMediaDescriptor('sticker', content.stickerMessage?.mimetype, null, wa, sock);
      break;
    case 'locationMessage':
      type = 'location';
      text = describeLocation(content.locationMessage);
      break;
    case 'liveLocationMessage':
      type = 'location';
      text = describeLiveLocation(content.liveLocationMessage);
      break;
    case 'contactMessage':
      type = 'contact';
      text = describeContact(content.contactMessage);
      break;
    case 'contactsArrayMessage':
      type = 'contact';
      text = describeContactsArray(content.contactsArrayMessage);
      break;
    case 'pollCreationMessage':
    case 'pollCreationMessageV2':
    case 'pollCreationMessageV3':
      type = 'poll';
      text = describePoll(content[ctype]);
      break;
    case 'eventMessage':
      type = 'event';
      text = describeEvent(content.eventMessage);
      break;
    default:
      return null;
  }

  const fromMe = key.fromMe ?? false;
  const quoted = extractQuoted(content, ctype);
  const mentionedJids = extractMentions(content, ctype);
  // pushName only names the DM conversation when it comes from the OTHER side (on fromMe it is my name).
  const conv = resolveConversation(key.remoteJid, groupName, fromMe ? null : wa.pushName);
  // In a DM, `key.participant` is null or empty: the "other side" is the `remoteJid`.
  // For MY messages (fromMe) in a DM, the sender is the account ITSELF — using
  // `remoteJid` (= the partner) would pollute the notion of "who am I". Bug #23.
  const meId = sock.user?.id;
  const sender = fromMe
    ? (meId ?? key.participant ?? key.remoteJid)
    : key.participant || key.remoteJid;
  return {
    id: key.id,
    groupJid: key.remoteJid,
    groupName: conv.groupName,
    isDirect: conv.isDirect,
    conversationSlug: conv.conversationSlug,
    sender,
    senderName: fromMe ? 'Você' : (wa.pushName ?? key.participant?.split('@')[0]) || 'desconhecido',
    fromMe,
    timestamp: toDate(wa.messageTimestamp),
    type,
    text,
    quotedText: quoted.text,
    quotedSender: quoted.sender,
    ...(mentionedJids.length ? { mentionedJids } : {}),
    media,
    ...(duracao && duracao > 0 ? { duracao_s: duracao } : {}),
    ...(paginas && paginas > 0 ? { paginas } : {}),
    origem: origemDe(wa),
  };
}

/** Converts a Baileys reaction (messages.reaction) into an InboundReaction. */
export function mapReaction(
  item: { key: WAMessageKey; reaction: proto.IReaction },
  groupName: string,
): InboundReaction | null {
  const targetId = item.key?.id;
  const groupJid = item.key?.remoteJid;
  if (!targetId || !groupJid) return null;

  const conv = resolveConversation(groupJid, groupName, null);

  const reactorKey = item.reaction?.key;
  const reactor = reactorKey?.participant || reactorKey?.remoteJid || '';
  const fromMe = reactorKey?.fromMe ?? false;
  const ts = item.reaction?.senderTimestampMs;
  const millis =
    typeof ts === 'number'
      ? ts
      : ts && typeof (ts as { toNumber?: () => number }).toNumber === 'function'
        ? (ts as { toNumber: () => number }).toNumber()
        : Date.now();

  return {
    groupJid,
    groupName: conv.groupName,
    isDirect: conv.isDirect,
    conversationSlug: conv.conversationSlug,
    targetId,
    emoji: item.reaction?.text ?? '',
    reactor,
    reactorName: fromMe ? 'Você' : (reactor.split('@')[0] ?? ''),
    fromMe,
    timestamp: new Date(millis),
  };
}

/** Valid Baileys presence states (WAPresence). */
const PRESENCE_STATES = new Set<PresenceState>([
  'available',
  'unavailable',
  'composing',
  'recording',
  'paused',
]);

/**
 * Reduces the `presences` map of a `presence.update` (presence PER participant)
 * to ONE state representative of the conversation. Prioritizes visible activity (typing/
 * recording > online > offline) — in a group, "someone typing" is the useful signal.
 * Returns null if the event carries no interpretable presence.
 */
export function mapPresence(
  chatJid: string,
  knownGroupName: string,
  presences: Record<string, { lastKnownPresence?: string; lastSeen?: number | null }>,
): InboundPresence | null {
  const conv = resolveConversation(chatJid, knownGroupName, null);
  // "Interest" rank: active activity beats online, which beats offline.
  const RANK: Record<PresenceState, number> = {
    composing: 4,
    recording: 4,
    available: 2,
    paused: 1,
    unavailable: 0,
  };
  let best: { participant: string; state: PresenceState; lastSeen: number | null } | null = null;
  for (const [participant, data] of Object.entries(presences ?? {})) {
    const raw = data?.lastKnownPresence;
    if (!raw || !PRESENCE_STATES.has(raw as PresenceState)) continue;
    const state = raw as PresenceState;
    const lastSeen = typeof data?.lastSeen === 'number' ? data.lastSeen : null;
    if (!best || RANK[state] > RANK[best.state]) {
      best = { participant, state, lastSeen };
    }
  }
  if (!best) return null;
  return {
    chatJid,
    isDirect: conv.isDirect,
    conversationSlug: conv.conversationSlug,
    participant: best.participant,
    state: best.state,
    lastSeen: best.lastSeen,
    timestamp: new Date(),
  };
}

/**
 * Derives the outcome (`CallOutcome`) from Baileys' raw status. A
 * call evolves (offer/ringing → accept/reject/timeout/terminate); we reduce it to
 * missed/answered/rejected/ongoing. `timeout` and a `terminate` that
 * was never accepted = missed (the most valuable triage signal).
 */
function callOutcome(status: string): CallOutcome {
  switch (status) {
    case 'accept':
      return 'accepted';
    case 'reject':
      return 'rejected';
    case 'timeout':
    case 'terminate':
      // terminate without a prior accept = missed; the reader reconciles (last wins),
      // so an accept that arrives earlier keeps 'accepted'.
      return 'missed';
    default:
      return 'ongoing';
  }
}

/**
 * Converts a Baileys call event (`WACallEvent`) into a domain InboundCall.
 * Filters only on the presence of id/from; the gateway decides what to persist.
 * The caller's name is best-effort (user-part of the JID) — the panel resolves it better.
 */
export function mapCall(c: WACallEvent): InboundCall | null {
  if (!c.id || !c.from) return null;
  // The call "belongs" to the conversation: in a group, to the group jid; in a DM, to whoever called.
  const chatJid = c.isGroup && c.groupJid ? c.groupJid : c.from;
  const conv = resolveConversation(chatJid, chatJid, null);
  const fromName = (c.from.split('@')[0] ?? '').split(':')[0] || 'desconhecido';
  return {
    callId: c.id,
    chatJid,
    isDirect: conv.isDirect,
    conversationSlug: conv.conversationSlug,
    from: c.from,
    fromName,
    isVideo: c.isVideo ?? false,
    isGroup: c.isGroup ?? false,
    status: c.status,
    outcome: callOutcome(c.status),
    timestamp: c.date instanceof Date ? c.date : new Date(),
  };
}

/**
 * Extracts the new text of a message edit. Baileys delivers the edit via
 * `messages.update` with `update.message = { editedMessage: { message: <new> } }`.
 * `normalizeMessageContent` unwraps `editedMessage` automatically, so
 * we take the text from the already-normalized content (conversation/extendedText/caption).
 * Returns null if there is no interpretable text.
 */
export function editedTextFrom(message: proto.IMessage | null | undefined): string | null {
  if (!message) return null;
  const content = normalizeMessageContent(message);
  if (!content) return null;
  const ctype = getContentType(content);
  if (!ctype) return null;
  switch (ctype) {
    case 'conversation':
      return content.conversation ?? '';
    case 'extendedTextMessage':
      return content.extendedTextMessage?.text ?? '';
    case 'imageMessage':
      return content.imageMessage?.caption ?? '';
    case 'videoMessage':
      return content.videoMessage?.caption ?? '';
    case 'documentMessage':
      return content.documentMessage?.caption ?? '';
    default:
      return null;
  }
}

/**
 * Translates Baileys' numeric `status` (enum WebMessageInfo.Status) into our
 * ReceiptStatus. PLAYED (audio listened to) is treated as 'read'. Returns null for
 * states that do not matter (ERROR/PENDING) or unknown ones.
 */
export function mapStatusCode(status: number | null | undefined): ReceiptStatus | null {
  switch (status) {
    case 2: // SERVER_ACK
      return 'sent';
    case 3: // DELIVERY_ACK
      return 'delivered';
    case 4: // READ
    case 5: // PLAYED
      return 'read';
    default:
      return null;
  }
}

/** Normalizes a protobuf timestamp (number | Long) into milliseconds, or 0. */
export function toMillis(ts: number | { toNumber?: () => number } | null | undefined): number {
  if (typeof ts === 'number') return ts;
  if (ts && typeof ts.toNumber === 'function') return ts.toNumber();
  return 0;
}

function toDate(ts: WAMessage['messageTimestamp']): Date {
  let seconds = 0;
  if (typeof ts === 'number') {
    seconds = ts;
  } else if (ts && typeof (ts as { toNumber?: () => number }).toNumber === 'function') {
    seconds = (ts as { toNumber: () => number }).toNumber();
  }
  return new Date(seconds * 1000);
}

/** "📍 -23.5,-46.6 · Name · Address" — missing fields are omitted. */
function describeLocation(loc: proto.Message.ILocationMessage | null | undefined): string {
  if (!loc) return '📍 localização';
  const lat = typeof loc.degreesLatitude === 'number' ? loc.degreesLatitude : null;
  const lng = typeof loc.degreesLongitude === 'number' ? loc.degreesLongitude : null;
  const coords = lat !== null && lng !== null ? `${lat},${lng}` : null;
  const parts = [coords, loc.name?.trim() || null, loc.address?.trim() || null].filter(Boolean);
  return `📍 ${parts.length ? parts.join(' · ') : 'localização'}`;
}

function describeLiveLocation(loc: proto.Message.ILiveLocationMessage | null | undefined): string {
  if (!loc) return '📍 localização ao vivo';
  const lat = typeof loc.degreesLatitude === 'number' ? loc.degreesLatitude : null;
  const lng = typeof loc.degreesLongitude === 'number' ? loc.degreesLongitude : null;
  const coords = lat !== null && lng !== null ? ` ${lat},${lng}` : '';
  const caption = loc.caption?.trim() ? ` · ${loc.caption.trim()}` : '';
  return `📍 localização ao vivo${coords}${caption}`;
}

/** "👤 Name · +5511999998888" — extracts the phone from the vCard when possible. */
function describeContact(c: proto.Message.IContactMessage | null | undefined): string {
  if (!c) return '👤 contato';
  const name = c.displayName?.trim() || null;
  const phone = extractPhoneFromVcard(c.vcard);
  const parts = [name, phone].filter(Boolean);
  return `👤 ${parts.length ? parts.join(' · ') : 'contato'}`;
}

function describeContactsArray(c: proto.Message.IContactsArrayMessage | null | undefined): string {
  const list = c?.contacts ?? [];
  if (!list.length) return c?.displayName?.trim() ? `👤 ${c.displayName.trim()}` : '👤 contatos';
  const lines = list.map((item) => describeContact(item).replace(/^👤 /, ''));
  return `👤 ${lines.join('; ')}`;
}

/** Phone from the vCard (TEL line) — best-effort, returns null if not found. */
function extractPhoneFromVcard(vcard: string | null | undefined): string | null {
  if (!vcard) return null;
  const match = vcard.match(/TEL[^:]*:([+0-9()\s-]{4,})/i);
  return match?.[1] ? match[1].trim() : null;
}

/** "📊 Question? — option A / option B / option C" */
function describePoll(p: proto.Message.IPollCreationMessage | null | undefined): string {
  if (!p) return '📊 enquete';
  const name = p.name?.trim() || 'enquete';
  const options = (p.options ?? [])
    .map((o) => o.optionName?.trim())
    .filter((o): o is string => Boolean(o));
  return options.length ? `📊 ${name} — ${options.join(' / ')}` : `📊 ${name}`;
}

/** sha256(optionName) hash that WhatsApp uses to match vote↔option. */
function pollOptionHash(optionName: string): string {
  return createHash('sha256').update(optionName).digest().toString();
}

/** Options (name + hash) of a poll, in the original order. */
function pollOptions(p: proto.Message.IPollCreationMessage): { name: string; hash: string }[] {
  return (p.options ?? [])
    .map((o) => o.optionName?.trim())
    .filter((n): n is string => Boolean(n))
    .map((name) => ({ name, hash: pollOptionHash(name) }));
}

/**
 * Extracts the structured poll from a creation (`pollCreationMessage*`) +
 * the `messageSecret` (server-side, base64) needed to decrypt the votes.
 * Returns null if it is not a poll or the essentials are missing. The secret comes from the
 * `messageContextInfo` of the ORIGINAL message (not from the normalized content).
 */
export function mapPoll(
  wa: WAMessage,
  groupName: string,
): { poll: InboundPoll; secretB64: string; creatorJid: string } | null {
  const { key } = wa;
  if (!key.remoteJid || !key.id) return null;
  const content = normalizeMessageContent(wa.message);
  const ctype = content ? getContentType(content) : undefined;
  if (
    !content ||
    (ctype !== 'pollCreationMessage' &&
      ctype !== 'pollCreationMessageV2' &&
      ctype !== 'pollCreationMessageV3')
  ) {
    return null;
  }
  const p = content[ctype];
  if (!p) return null;
  const secret = wa.message?.messageContextInfo?.messageSecret ?? p.encKey ?? null;
  if (!secret) return null;
  const options = pollOptions(p);
  if (!options.length) return null;
  const conv = resolveConversation(key.remoteJid, groupName, null);
  // Poll author: in a group it is the participant; in a DM/own, the remoteJid/me.
  const creatorJid = key.fromMe
    ? key.participant || key.remoteJid
    : key.participant || key.remoteJid;
  return {
    poll: {
      pollMsgId: key.id,
      groupJid: key.remoteJid,
      isDirect: conv.isDirect,
      conversationSlug: conv.conversationSlug,
      question: p.name?.trim() || 'enquete',
      options,
      selectableCount: typeof p.selectableOptionsCount === 'number' ? p.selectableOptionsCount : 0,
      timestamp: toDate(wa.messageTimestamp),
    },
    secretB64: Buffer.from(secret).toString('base64'),
    creatorJid,
  };
}

/** "📅 Name · 22/06 14:00 · place" — missing fields are omitted. */
function describeEvent(e: proto.Message.IEventMessage | null | undefined): string {
  if (!e) return '📅 evento';
  const name = e.name?.trim() || 'evento';
  const start = toMillis(e.startTime as number | { toNumber?: () => number } | null | undefined);
  const when = start > 0 ? new Date(start * 1000).toISOString() : null;
  const where =
    e.location?.name?.trim() || e.location?.address?.trim() || (e.joinLink?.trim() ?? null);
  const parts = [name, when, where].filter(Boolean);
  return `📅 ${parts.join(' · ')}`;
}

/** JIDs tagged (@) in the message; empty when nobody is. Can be phone JIDs or LIDs. */
export function extractMentions(content: proto.IMessage, ctype: keyof proto.IMessage): string[] {
  const node = (content as Record<string, unknown>)[ctype] as
    | { contextInfo?: { mentionedJid?: (string | null)[] | null } }
    | undefined;
  const list = node?.contextInfo?.mentionedJid;
  if (!Array.isArray(list)) return [];
  return [...new Set(list.filter((j): j is string => typeof j === 'string' && j.length > 0))];
}

function extractQuoted(
  content: proto.IMessage,
  ctype: keyof proto.IMessage,
): { text: string | null; sender: string | null } {
  const node = (content as Record<string, unknown>)[ctype] as
    | { contextInfo?: { quotedMessage?: proto.IMessage; participant?: string | null } }
    | undefined;
  const ctx = node?.contextInfo;
  const quoted = ctx?.quotedMessage;
  if (!quoted) return { text: null, sender: null };
  const text =
    quoted.conversation ??
    quoted.extendedTextMessage?.text ??
    quoted.imageMessage?.caption ??
    quoted.videoMessage?.caption ??
    '[mídia citada]';
  return { text, sender: ctx?.participant || null };
}
