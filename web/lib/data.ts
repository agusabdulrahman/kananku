import { createReadStream } from 'node:fs';
import { access, readdir, readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { basename } from 'node:path';
import { buildContacts, type Contacts, displayNameOf, numberFromJid } from './contacts';
import { CHATS_FILE, DATA_DIR, safeDataPath } from './paths';
import { remetenteDaLinha } from './remetente';
import { cachedByStat } from './file-cache';
import { readTriage } from './triage';

/** Mirrors the MessageRecord written by the collector in messages.jsonl. */
export interface MessageRecord {
  id: string;
  timestamp: string;
  group: string;
  groupJid: string;
  sender: string;
  senderName: string;
  /** true if sent by the account itself (old messages may not have it). */
  fromMe?: boolean;
  type:
    | 'text'
    | 'audio'
    | 'video'
    | 'image'
    | 'document'
    | 'sticker'
    | 'gif'
    | 'location'
    | 'contact'
    | 'poll'
    | 'event';
  text: string;
  quotedText: string | null;
  /** JID of whoever wrote the quoted message (reply), if any. */
  quotedSender?: string | null;
  /** JIDs tagged (@) in the message, when any (phone JIDs or LIDs). */
  mentionedJids?: string[];
  mediaPath: string | null;
  /** Only on a message from the account itself (or a bot). See `Origem`. */
  origem?: Origem;
  /** `painel` = sent by a person in the panel (`usuario` is their login); `ia` = the panel's AI auto-send. */
  ator?: 'painel' | 'ia';
  usuario?: string;
}

/**
 * Where a message from the account itself came from (the collector decides at capture):
 * `coletor` = this process sent it (MCP, panel, control API); `celular` =
 * main device; `web` = WhatsApp Web/Desktop; `ia_meta` = Meta AI on behalf of
 * the account. Old and received messages do not have the field.
 */
export type Origem = 'coletor' | 'celular' | 'web' | 'ia_meta';

interface ReactionRecord {
  targetId: string;
  emoji: string;
  reactor: string;
  reactorName: string;
  fromMe: boolean;
  timestamp: string;
}

export interface ReactionView {
  emoji: string;
  reactor: string;
  by: string;
  fromMe: boolean;
}

interface ReceiptRecord {
  targetId: string;
  status: 'sent' | 'delivered' | 'read';
  readBy: number;
  deliveredBy: number;
  /** JIDs of those who read — absent in old records. */
  readByJids?: string[];
  /** JIDs of those who received — absent in old records. */
  deliveredByJids?: string[];
  timestamp: string;
}

/** Delivery/read of an own message (attached only on fromMe). */
export interface ReceiptView {
  status: 'sent' | 'delivered' | 'read';
  /** Participants who have already read (in a group). 0 when not available. */
  readBy: number;
  /** Participants who have already received. 0 when not available. */
  deliveredBy: number;
  /**
   * Resolved names of those who read. An empty array when not available (old records
   * without readByJids) — in that case the fallback is the numeric count.
   */
  readByNames: string[];
}

/** Poll definition persisted by the collector (polls.jsonl). No secret. */
interface PollRecord {
  pollMsgId: string;
  question: string;
  options: { name: string; hash: string }[];
  selectableCount: number;
  timestamp: string;
}

/** Persisted poll vote (poll-votes.jsonl). Dedup by (pollMsgId, voter). */
interface PollVoteRecord {
  pollMsgId: string;
  voter: string;
  voterName: string;
  selectedHashes: string[];
  timestamp: string;
}

/** One option of the already-tallied poll (count + names of who voted). */
export interface PollOptionView {
  text: string;
  votes: number;
  /** Resolved names of who voted for this option (best-effort). */
  voters: string[];
}

/** Tallied poll, attached to the matching `type:'poll'` message. */
export interface PollView {
  question: string;
  options: PollOptionView[];
  totalVotes: number;
  /** true if the poll accepts marking more than one option (selectableCount != 1). */
  multiSelect: boolean;
  /** true if the account itself voted (some fromMe vote). */
  youVoted: boolean;
}

/** Tallied call (calls.jsonl), turned into a timeline item. */
interface CallRecord {
  callId: string;
  from: string;
  fromName: string;
  isVideo: boolean;
  isGroup: boolean;
  status: string;
  outcome: 'missed' | 'accepted' | 'rejected' | 'ongoing';
  timestamp: string;
}

/** Persisted edit (edits.jsonl) — the last per targetId wins. */
interface EditRecord {
  targetId: string;
  newText: string;
  timestamp: string;
}

/** Persisted revocation (deletes.jsonl) — any line marks it as deleted. */
interface DeleteRecord {
  targetId: string;
  by: string | null;
  timestamp: string;
}

/** Call turned into a timeline item (attached to `MessageView` when type==='call'). */
export interface CallView {
  /** Outcome derived for the UI. */
  outcome: 'missed' | 'accepted' | 'rejected' | 'ongoing';
  isVideo: boolean;
  isGroup: boolean;
  /** Name of the caller (best-effort, resolved from the contacts map). */
  fromName: string;
}

/**
 * Message enriched with transcription, reactions and (if fromMe) receipt.
 * `type` extends the record's with `'call'` — a synthetic system item
 * (it does not come from messages.jsonl, it is built from calls.jsonl on read).
 */
export interface MessageView extends Omit<MessageRecord, 'type'> {
  type: MessageRecord['type'] | 'call';
  transcript: string | null;
  reactions: ReactionView[];
  /** Delivery/read status; present only on fromMe messages with a receipt. */
  receipt: ReceiptView | null;
  /** Poll tally; present only on `type:'poll'` messages. */
  poll: PollView | null;
  /** Call data; present only on synthetic `type:'call'` items. */
  call?: CallView | null;
  /** true if the message was edited by the author (the text is already the new one). */
  edited?: boolean;
  /** true if the message was deleted ("for everyone") — content hidden in the UI. */
  deleted?: boolean;
}

export interface GroupSummary {
  slug: string;
  name: string;
  messageCount: number;
  lastTimestamp: string | null;
  /** Relative path (for /api/media/...) of the group photo, if any. */
  avatarPath: string | null;
  /** Preview of the last message ("Fulano: texto" / "Você: [áudio]"). */
  lastPreview: string | null;
  /** Unread messages (from third parties) since the last visit (lastSeen). */
  unread: number;
  /** true if the chat is pinned to the top by the user. */
  pinned?: boolean;
  /** Unix timestamp of when it was pinned (to order pinned ones among themselves). */
  pinnedAt?: number | null;
  /** true if notifications are muted. */
  muted?: boolean;
  /** true if the chat is archived. */
  archived?: boolean;
  /** Last activity according to WhatsApp (unix s), if known. */
  lastActivity?: number | null;
  /** Chat tags (company/contract/personal) set in triage. */
  etiquetas?: string[];
}

const TYPE_LABEL: Record<string, string> = {
  audio: "áudio",
  image: "imagem",
  video: "vídeo",
  gif: "GIF",
  document: "documento",
  sticker: "figurinha",
  location: "localização",
  contact: "contato",
  poll: "enquete",
  event: "evento",
};

/** Builds the "Who: text" preview of the last message for the sidebar. */
function previewOf(r: MessageRecord, contacts: Contacts): string {
  const who = r.fromMe ? "Você" : displayNameOf(contacts, r.senderName, numberFromJid(r.sender));
  const body = r.text?.trim() || (r.type !== "text" ? `[${TYPE_LABEL[r.type] ?? r.type}]` : "");
  return body ? `${who}: ${body}` : who;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function parseJsonl(raw: string): MessageRecord[] {
  const out: MessageRecord[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const rec = JSON.parse(trimmed) as MessageRecord;
      const sender = remetenteDaLinha(rec);
      if (sender) rec.sender = sender;
      out.push(rec);
    } catch {
      // linha corrompida (ex.: escrita parcial concorrente) — ignora
    }
  }
  // The collector writes by arrival. Backfills may append old messages at the end.
  return out.sort((a, b) => (a.timestamp ?? '').localeCompare(b.timestamp ?? ''));
}

/** Path of the transcription sidecar for a media file. */
export function transcriptPathFor(slug: string, mediaPath: string): string {
  return safeDataPath(slug, 'transcripts', `${basename(mediaPath)}.txt`);
}

async function readTranscript(slug: string, mediaPath: string | null): Promise<string | null> {
  if (!mediaPath) return null;
  try {
    const path = transcriptPathFor(slug, mediaPath);
    if (!(await exists(path))) return null;
    return (await readFile(path, 'utf8')).trim() || null;
  } catch {
    return null;
  }
}

/**
 * Display name of the conversation. For DMs (slug `dm-<id>`), the partner `group`/title
 * only comes out right on RECEIVED messages (mine record the raw id); so it takes the
 * `senderName` of the last received message ("Maria Clara"). Otherwise it uses the fallback.
 */
export function conversationName(
  slug: string,
  fallback: string,
  msgs: ReadonlyArray<{ fromMe?: boolean; senderName?: string }>,
): string {
  if (!slug.startsWith('dm-')) return fallback;
  let cru: string | null = null;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.fromMe || !m.senderName || m.senderName === 'Você') continue;
    // Prefers a readable name; a numeric id/"desconhecido" stays as a reserve.
    if (m.senderName !== 'desconhecido' && !/^\d{6,}$/.test(m.senderName)) return m.senderName;
    cru ??= m.senderName;
  }
  return cru ?? fallback;
}

/** Format of the `.chats.json` sidecar written by the collector. */
interface ChatStateEntry {
  pinned: boolean;
  pinnedAt: number | null;
  muted: boolean;
  archived: boolean;
  markedAsUnread: boolean;
  /** Last activity according to WhatsApp (unix s) — "out of date" detector. */
  lastActivity?: number | null;
}

interface ChatStateSidecar {
  version: 1;
  updatedAt: string;
  chats: Record<string, ChatStateEntry>;
}

/**
 * Reads the `.chats.json` sidecar written by the collector. Tolerant of absence:
 * returns an empty map if the file does not exist or is invalid.
 */
async function readChatStates(): Promise<Record<string, ChatStateEntry>> {
  try {
    const raw = await readFile(CHATS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as ChatStateSidecar;
    return parsed?.chats ?? {};
  } catch {
    // Missing file (old collector) or corrupted — tolerates silently.
    return {};
  }
}

/** Lists the collected groups (one folder per group in DATA_DIR). */
export async function listGroups(opts: { lastSeen?: Record<string, string> } = {}): Promise<GroupSummary[]> {
  if (!(await exists(DATA_DIR))) return [];
  const entries = await readdir(DATA_DIR, { withFileTypes: true });
  const groups: GroupSummary[] = [];
  const [{ lastSeen, etiquetas }, chatStates, contacts] = await Promise.all([
    readTriage(),
    readChatStates(),
    buildContacts(),
  ]);

  // Parallel + mtime cache: the hot path becomes one stat() per chat;
  // the jsonl parse only runs for a file that changed since the last read.
  const summaries = await Promise.all(
    entries.map(async (entry): Promise<GroupSummary | null> => {
    if (!entry.isDirectory()) return null;
    const slug = entry.name;
    const jsonlPath = safeDataPath(slug, 'messages.jsonl');

    const records = await cachedByStat(jsonlPath, parseJsonl);
    if (!records) return null;
    const last = records.at(-1);
    const hasAvatar = await exists(safeDataPath(slug, 'avatar.jpg'));
    const seen = (opts.lastSeen ?? lastSeen)[slug];
    const unread = seen
      ? records.filter((r) => !r.fromMe && r.timestamp > seen).length
      : 0;

    const state = chatStates[slug];
    return {
      slug,
      name: (() => {
        const raw = conversationName(slug, last?.group ?? slug, records);
        if (!slug.startsWith('dm-')) return raw;
        // DM: never display a raw slug/id — resolve via the contacts index.
        return displayNameOf(contacts, raw === slug ? '' : raw, slug.slice(3));
      })(),
      messageCount: records.length,
      lastTimestamp: last?.timestamp ?? null,
      avatarPath: hasAvatar ? `${slug}/avatar.jpg` : null,
      lastPreview: last ? previewOf(last, contacts) : null,
      unread,
      pinned: state?.pinned ?? false,
      pinnedAt: state?.pinnedAt ?? null,
      muted: state?.muted ?? false,
      archived: state?.archived ?? false,
      lastActivity: state?.lastActivity ?? null,
      etiquetas: etiquetas[slug] ?? [],
    };
    }),
  );
  groups.push(...summaries.filter((g): g is GroupSummary => g !== null));

  // Ordering: pinned on top (by pinnedAt desc, then by recency), then
  // active by recency, archived last.
  groups.sort((a, b) => {
    const aPin = a.pinned ? 1 : 0;
    const bPin = b.pinned ? 1 : 0;
    const aArc = a.archived ? 1 : 0;
    const bArc = b.archived ? 1 : 0;

    // Archived always after the non-archived.
    if (aArc !== bArc) return aArc - bArc;

    // Within pinned: by pinnedAt descending (most recently pinned first).
    if (aPin !== bPin) return bPin - aPin;
    if (aPin && bPin) {
      const pa = a.pinnedAt ?? 0;
      const pb = b.pinnedAt ?? 0;
      if (pa !== pb) return pb - pa;
    }

    // The rest: most recent first.
    return (b.lastTimestamp ?? '').localeCompare(a.lastTimestamp ?? '');
  });
  return groups;
}

/** Reads the group reactions and groups them by target message (the last per reactor wins). */
async function readReactions(slug: string): Promise<Map<string, ReactionView[]>> {
  const path = safeDataPath(slug, 'reactions.jsonl');
  const byTarget = new Map<string, ReactionView[]>();
  if (!(await exists(path))) return byTarget;

  // dedup by (target, reactor): the last line wins (covers swap/removal).
  const latest = new Map<string, ReactionRecord>();
  for (const line of (await readFile(path, 'utf8')).split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const r = JSON.parse(trimmed) as ReactionRecord;
      latest.set(`${r.targetId}|${r.reactor}`, r);
    } catch {
      // linha corrompida
    }
  }
  for (const r of latest.values()) {
    if (!r.emoji) continue; // reaction removed
    const list = byTarget.get(r.targetId) ?? [];
    list.push({ emoji: r.emoji, reactor: r.reactor, by: r.reactorName, fromMe: r.fromMe });
    byTarget.set(r.targetId, list);
  }
  return byTarget;
}

/** Reads the group receipts, dedup by targetId (the last line wins — status only advances). */
async function readReceipts(
  slug: string,
  contacts: Awaited<ReturnType<typeof buildContacts>>,
): Promise<Map<string, ReceiptView>> {
  const path = safeDataPath(slug, 'receipts.jsonl');
  const byTarget = new Map<string, ReceiptView>();
  if (!(await exists(path))) return byTarget;

  // Streaming: in a large group the file exceeds Node string cap (~2 GB).
  const linhas = createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity });
  for await (const line of linhas) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const r = JSON.parse(trimmed) as ReceiptRecord;

      // Resolves JIDs (usually LIDs in a group) to names via the map
      // enriched by the sidecar, filtering the account itself ("you"). Covers whoever
      // only read (did not post): the sidecar maps the LID -> name/phone.
      const jids: string[] = r.readByJids ?? [];
      const readByNames = jids
        .map((id) => {
          const num = numberFromJid(id);
          if (contacts.ownIds.has(num)) return null; // filters "you"
          const name = contacts.names.get(num);
          if (name && name !== num) return name;
          // No known name: shows the real phone if the sidecar knows it,
          // otherwise the raw id (LID) as a last resort.
          const phone = contacts.phones.get(num);
          return phone ? `+${phone}` : num;
        })
        .filter((n): n is string => n !== null);

      byTarget.set(r.targetId, {
        status: r.status,
        readBy: r.readBy ?? 0,
        deliveredBy: r.deliveredBy ?? 0,
        readByNames,
      });
    } catch {
      // linha corrompida
    }
  }
  return byTarget;
}

/**
 * Reads polls (polls.jsonl) and votes (poll-votes.jsonl) of a group and tallies by
 * option. The tally is IDEMPOTENT/re-vote: for each (poll, voter) only the
 * LAST vote counts (append-only on disk, last-wins here). Maps the option
 * hash -> count + names. Returns a Map by pollMsgId ready to attach.
 */
async function readPolls(
  slug: string,
  contacts: Awaited<ReturnType<typeof buildContacts>>,
): Promise<Map<string, PollView>> {
  const out = new Map<string, PollView>();
  const pollsPath = safeDataPath(slug, 'polls.jsonl');
  if (!(await exists(pollsPath))) return out;

  // Definitions (the last per id wins — re-registering is harmless).
  const defs = new Map<string, PollRecord>();
  for (const line of (await readFile(pollsPath, 'utf8')).split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const p = JSON.parse(trimmed) as PollRecord;
      if (p.pollMsgId) defs.set(p.pollMsgId, p);
    } catch {
      // linha corrompida
    }
  }
  if (defs.size === 0) return out;

  // Votes: the last vote per (poll, voter) wins — covers re-vote/swap.
  const latestVote = new Map<string, PollVoteRecord>();
  const votesPath = safeDataPath(slug, 'poll-votes.jsonl');
  if (await exists(votesPath)) {
    for (const line of (await readFile(votesPath, 'utf8')).split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const v = JSON.parse(trimmed) as PollVoteRecord;
        if (v.pollMsgId && v.voter) latestVote.set(`${v.pollMsgId}|${v.voter}`, v);
      } catch {
        // linha corrompida
      }
    }
  }

  for (const [pollMsgId, def] of defs) {
    // Accumulator by option hash (keeps the original option order).
    const byHash = new Map<string, { text: string; voters: string[] }>();
    for (const o of def.options) byHash.set(o.hash, { text: o.name, voters: [] });
    let total = 0;
    let youVoted = false;

    for (const v of latestVote.values()) {
      if (v.pollMsgId !== pollMsgId) continue;
      if (v.selectedHashes.length === 0) continue; // voto retirado (re-voto vazio)
      const num = numberFromJid(v.voter);
      const isMine = contacts.ownIds.has(num);
      if (isMine) youVoted = true;
      const name = isMine
        ? 'Você'
        : contacts.names.get(num) && contacts.names.get(num) !== num
          ? (contacts.names.get(num) as string)
          : v.voterName || num;
      let counted = false;
      for (const hash of v.selectedHashes) {
        const slot = byHash.get(hash);
        if (!slot) continue; // unknown hash (option outside the definition)
        slot.voters.push(name);
        counted = true;
      }
      if (counted) total += 1; // total = voters, not a sum of markings
    }

    out.set(pollMsgId, {
      question: def.question,
      options: [...byHash.values()].map((o) => ({
        text: o.text,
        votes: o.voters.length,
        voters: o.voters,
      })),
      totalVotes: total,
      multiSelect: def.selectableCount !== 1,
      youVoted,
    });
  }
  return out;
}

/**
 * Reads edits (edits.jsonl) — the last per targetId wins (a msg may be
 * edited several times). Applied on READ: messages.jsonl is append-only,
 * so the edit lives in the sidecar and swaps the text + marks "edited" here.
 */
async function readEdits(slug: string): Promise<Map<string, EditRecord>> {
  const path = safeDataPath(slug, 'edits.jsonl');
  const byTarget = new Map<string, EditRecord>();
  if (!(await exists(path))) return byTarget;
  for (const line of (await readFile(path, 'utf8')).split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const e = JSON.parse(trimmed) as EditRecord;
      if (e.targetId) byTarget.set(e.targetId, e); // last line wins
    } catch {
      // corrupted line
    }
  }
  return byTarget;
}

/** Reads revocations (deletes.jsonl) — the presence of targetId is enough to mark as deleted. */
async function readDeletes(slug: string): Promise<Set<string>> {
  const path = safeDataPath(slug, 'deletes.jsonl');
  const ids = new Set<string>();
  if (!(await exists(path))) return ids;
  for (const line of (await readFile(path, 'utf8')).split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const d = JSON.parse(trimmed) as DeleteRecord;
      if (d.targetId) ids.add(d.targetId);
    } catch {
      // linha corrompida
    }
  }
  return ids;
}

/**
 * Reads calls (calls.jsonl) and dedups by callId — the status evolves over the
 * call (append-only), so the LAST line of each callId wins. It becomes a
 * synthetic timeline item (`type:'call'`) sortable together with the messages.
 */
async function readCalls(
  slug: string,
  contacts: Awaited<ReturnType<typeof buildContacts>>,
): Promise<MessageView[]> {
  const path = safeDataPath(slug, 'calls.jsonl');
  if (!(await exists(path))) return [];
  const byId = new Map<string, CallRecord>();
  for (const line of (await readFile(path, 'utf8')).split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const c = JSON.parse(trimmed) as CallRecord;
      if (c.callId) byId.set(c.callId, c); // last line wins (status evolves)
    } catch {
      // corrupted line
    }
  }

  const out: MessageView[] = [];
  for (const c of byId.values()) {
    const num = numberFromJid(c.from);
    const name =
      (contacts.names.get(num) && contacts.names.get(num) !== num
        ? (contacts.names.get(num) as string)
        : null) ?? c.fromName;
    out.push({
      id: `call:${c.callId}`,
      timestamp: c.timestamp,
      group: '',
      groupJid: '',
      sender: c.from,
      senderName: name,
      fromMe: false,
      type: 'call',
      text: '',
      quotedText: null,
      quotedSender: null,
      mediaPath: null,
      transcript: null,
      reactions: [],
      receipt: null,
      poll: null,
      call: { outcome: c.outcome, isVideo: c.isVideo, isGroup: c.isGroup, fromName: name },
    });
  }
  return out;
}

/** Reads a group messages already with transcription, reactions, receipts and polls. */
/**
 * Raw records of the chat, straight from the mtime cache — no sidecars, no
 * transcriptions, no view rebuild. It is the reader for the aggregated views
 * (inbox, clients), which scan ALL chats per request: the full
 * path (readGroupMessages) opens a transcription file per media and
 * does not scale for a sweep.
 */
export async function readGroupRecords(slug: string): Promise<MessageRecord[]> {
  const records = await cachedByStat(safeDataPath(slug, 'messages.jsonl'), parseJsonl);
  return records ?? [];
}

/** Total messages of a chat (parse cached by mtime — cheap). */
export async function countGroupMessages(slug: string): Promise<number> {
  return (await readGroupRecords(slug)).length;
}

/**
 * Message window (WhatsApp style): without opts returns EVERYTHING (internal/
 * legacy use); with `limit` returns the last N, and with `before` (id) the N
 * before that message — for pagination on scrolling up. The window is
 * cut BEFORE enrichment (transcription opens a file per media),
 * so limiting also cuts the I/O cost, not just the payload.
 */
export async function readGroupMessages(
  slug: string,
  opts: { limit?: number; before?: string } = {},
): Promise<MessageView[]> {
  const jsonlPath = safeDataPath(slug, 'messages.jsonl');
  const all = await cachedByStat(jsonlPath, parseJsonl);
  if (!all) return [];
  let records = all;
  let inicio = 0;
  let antesDe: string | undefined;
  if (opts.limit || opts.before) {
    let end = all.length;
    if (opts.before) {
      const idx = all.findIndex((r) => r.id === opts.before);
      if (idx < 0) return []; // anchor gone (rotation/merge) → end of pagination
      end = idx;
      antesDe = all[idx]?.timestamp;
    }
    inicio = Math.max(0, end - (opts.limit ?? end));
    records = all.slice(inicio, end);
  }
  const [reactions, contacts] = await Promise.all([
    readReactions(slug),
    buildContacts(),
  ]);
  const [receipts, polls, edits, deletes, calls] = await Promise.all([
    readReceipts(slug, contacts),
    readPolls(slug, contacts),
    readEdits(slug),
    readDeletes(slug),
    readCalls(slug, contacts),
  ]);
  const views = await Promise.all(
    records.map(async (r) => {
      const deleted = deletes.has(r.id);
      const edit = edits.get(r.id);
      // Deleted: hides content/media/transcription, preserves author+timestamp.
      // Edited: swaps the text for the new one and marks the badge (does not touch media).
      const text = deleted ? '' : (edit ? edit.newText : r.text);
      return {
        ...r,
        text,
        mediaPath: deleted ? null : r.mediaPath,
        transcript: deleted ? null : await readTranscript(slug, r.mediaPath),
        reactions: reactions.get(r.id) ?? [],
        receipt: r.fromMe ? (receipts.get(r.id) ?? null) : null,
        poll: r.type === 'poll' ? (polls.get(r.id) ?? null) : null,
        edited: Boolean(edit) && !deleted,
        deleted,
      } satisfies MessageView;
    }),
  );

  // Interleaves the calls (system items) by timestamp with the messages —
  // restricted to the window range, otherwise old calls leak into it.
  let windowCalls = calls;
  if ((opts.limit || opts.before) && calls.length > 0) {
    const first = inicio > 0 ? records[0]?.timestamp : undefined;
    windowCalls = calls.filter(
      (c) => (!first || c.timestamp >= first) && (!antesDe || c.timestamp < antesDe),
    );
  }
  if (windowCalls.length === 0) return views;
  return [...views, ...windowCalls].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}
