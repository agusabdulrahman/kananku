import type { Readable } from 'node:stream';
import type {
  CallRecord,
  DeleteRecord,
  EditRecord,
  GatewayStatus,
  GroupInfo,
  InboundCall,
  InboundDelete,
  InboundEdit,
  InboundMessage,
  InboundPoll,
  InboundPollVote,
  InboundPresence,
  InboundReaction,
  InboundReceipt,
  MediaKind,
  MessageRecord,
  MetaEnvio,
  OutboundMedia,
  PollRecord,
  PollVoteRecord,
  ReactionRecord,
  ReceiptRecord,
} from './message.js';

/**
* WhatsApp entry port. Implemented by the Baileys adapter.
* The application depends ONLY on this interface: swapping the lib means swapping one file.
 */
export interface WhatsAppGateway {
  /** Connects, handles QR and reconnection. Resolves when the 1st connection starts. */
  start(): Promise<void>;
  /** Closes the connection cleanly. */
  stop(): Promise<void>;
  /** Registers a handler for each new group message (real time). */
  onMessage(handler: (message: InboundMessage) => void): void;
  /** Registers a handler fired when the group list is (re)loaded. */
  onGroups(handler: (groups: GroupInfo[]) => void): void;
  /** Registers a handler for connection state changes (QR, open, close). */
  onStatus(handler: (status: GatewayStatus) => void): void;
  /** Registers a handler for reactions (emoji) to messages. */
  onReaction(handler: (reaction: InboundReaction) => void): void;
  /** Registers a handler for delivery/read receipts of own messages. */
  onReceipt(handler: (receipt: InboundReceipt) => void): void;
  /** Registers a handler for presence (typing/online/last seen), READ only. */
  onPresence(handler: (presence: InboundPresence) => void): void;
  /** Registers a handler for poll creation (definition + options). */
  onPoll(handler: (poll: InboundPoll) => void): void;
  /** Registers a handler for an already decrypted poll vote. */
  onPollVote(handler: (vote: InboundPollVote) => void): void;
  /** Registers a handler for call events (offer/accept/reject/timeout...). */
  onCall(handler: (call: InboundCall) => void): void;
  /** Registers a handler for an edit of a received message (new text). */
  onEdit(handler: (edit: InboundEdit) => void): void;
  /** Registers a handler for revocation ("deleted for everyone") of a received message. */
  onDelete(handler: (del: InboundDelete) => void): void;
  /** Sends text. `mentions` are the tagged jids and `citar` is the id of a message received in the chat. */
  sendText(
    jid: string,
    text: string,
    mentions?: string[],
    meta?: MetaEnvio,
    citar?: string,
  ): Promise<void>;
  /** Sends media (image, document, audio or video) to a group/contact (jid). */
  sendMedia(jid: string, media: OutboundMedia, meta?: MetaEnvio): Promise<void>;
  /**
   * Checks whether a number (digits only, with country code, e.g. 5511999999999) has a
* WhatsApp account. Returns the canonical jid if it exists, null otherwise.
   */
  checkNumber(number: string): Promise<{ exists: boolean; jid: string | null }>;
  /**
   * Reacts (emoji) to a message identified by `key`. Empty `emoji` ('')
* removes the reaction. The reaction itself is also emitted in the onReaction flow.
   */
  sendReaction(
    jid: string,
    key: { id: string; participant?: string; fromMe?: boolean },
    emoji: string,
  ): Promise<void>;
  /** Edits an OWN already-sent message (the new text replaces it; WhatsApp marks it "edited"). */
  editText(jid: string, msgId: string, texto: string): Promise<void>;
  /**
   * Humanized delivery: plays the score (pauses → typing → bubbles).
* Presence is best-effort; a failed bubble aborts the rest. The `signal`
* cancels between steps (never cuts a send already fired): `cancelado: true`
* and `enviados` says how many bubbles went out before. `aoEnviar` is called right
* after each bubble goes out, with the running count, so whoever follows
* the delivery knows the progress before it finishes.
   */
  entregarHumano(
    jid: string,
    plano: import('../humano/plano.js').Passo[],
    signal?: AbortSignal,
    aoEnviar?: (enviados: number) => void,
    meta?: MetaEnvio,
  ): Promise<{ enviados: number; total: number; cancelado: boolean }>;
  /** Marks the last message received in the chat as read (the "seen"). Best-effort. */
  marcarLido(jid: string): Promise<void>;
  /** Global account presence (online/offline). Best-effort. */
  sendPresence(estado: 'available' | 'unavailable'): Promise<void>;
  /**
* URL (high-res) of a group's profile picture, or null if none/error.
* Wraps the Baileys call; the download itself is done by the application.
   */
  getAvatarUrl(jid: string): Promise<string | null>;
  /** Edits the profile name (push name). Throws if disconnected. */
  updateProfileName(nome: string): Promise<void>;
  /** Edits the profile "about" text (status). Throws if disconnected. */
  updateProfileStatus(recado: string): Promise<void>;
  /**
* Edits the profile picture from a local file path.
* The gateway reads the file via `{ url: path }` (same as media sending).
* Throws if disconnected.
   */
  updateProfilePicture(path: string): Promise<void>;
}

/**
* Persistence port. Implemented by the filesystem adapter today;
* tomorrow it could be a database (for a panel) without touching the application.
 */
export interface MessageStore {
  /** True if the media already exists (dedup). */
  hasMedia(groupSlug: string, kind: MediaKind, fileName: string): Promise<boolean>;
  /** Writes the media from a stream. Returns the saved relative path. */
  saveMedia(groupSlug: string, kind: MediaKind, fileName: string, data: Readable): Promise<string>;
  /** Appends the record to the group log (jsonl + md). */
  saveRecord(groupSlug: string, record: MessageRecord): Promise<void>;
  /** Appends a reaction to the group's reactions.jsonl. */
  saveReaction(groupSlug: string, reaction: ReactionRecord): Promise<void>;
  /** Appends a receipt (delivery/read) to the group's receipts.jsonl. */
  saveReceipt(groupSlug: string, receipt: ReceiptRecord): Promise<void>;
  /** Appends (deduped by id in the reader) a poll definition to polls.jsonl. */
  savePoll(groupSlug: string, poll: PollRecord): Promise<void>;
  /** Appends a poll vote to poll-votes.jsonl (last per voter wins). */
  savePollVote(groupSlug: string, vote: PollVoteRecord): Promise<void>;
  /** Appends a call to calls.jsonl (append-only; deduped by callId in the reader). */
  saveCall(groupSlug: string, call: CallRecord): Promise<void>;
  /** Appends a message edit to edits.jsonl (append-only; last per id wins). */
  saveEdit(groupSlug: string, edit: EditRecord): Promise<void>;
  /** Appends a revocation to deletes.jsonl (append-only; applied on read). */
  saveDelete(groupSlug: string, del: DeleteRecord): Promise<void>;
  /** Saves (overwrites) the group picture at <slug>/avatar.jpg from a stream. */
  saveAvatar(groupSlug: string, data: Readable): Promise<void>;
}
