/*
 * Copyright 2026 Rodrigo Sumioshi
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import type {
  AnyMessageContent,
  BaileysEventMap,
  WACallEvent,
  WAMessage,
  WAMessageKey,
  WASocket,
} from 'baileys';
import makeWASocket, {
  DEFAULT_CONNECTION_CONFIG,
  DisconnectReason,
  decryptPollVote,
  fetchLatestWaWebVersion,
  getContentType,
  getKeyAuthor,
  jidNormalizedUser,
  normalizeMessageContent,
  type proto,
  useMultiFileAuthState,
  WAMessageStubType,
} from 'baileys';
import qrcode from 'qrcode-terminal';
import type {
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
  MetaEnvio,
  OutboundMedia,
  ReceiptStatus,
} from '../core/message.js';
import type { WhatsAppGateway } from '../core/ports.js';
import { RecusaEnvio } from '../humano/fila-core.js';
import type { Passo } from '../humano/plano.js';
import { dormir as dormirAbortavel } from '../humano/tempo.js';
import { baileysLogger, logger } from '../logger.js';
import { ChatStateStore } from '../storage/chatStateStore.js';
import { ContactStore } from '../storage/contactStore.js';
import { PollStore } from '../storage/pollStore.js';
import { archiveAuthDir } from './auth-reset.js';
import {
  editedTextFrom,
  isDirectJid,
  mapCall,
  mapMessage,
  mapPoll,
  mapPresence,
  mapReaction,
  mapStatusCode,
  resolveConversation,
  toMillis,
} from './mapper.js';
import { MIME_BY_EXT } from './mime.js';
import { lerOndas } from './ondas.js';

type ConnectionUpdate = BaileysEventMap['connection.update'];
type MessagesUpsert = BaileysEventMap['messages.upsert'];
type MessagesReaction = BaileysEventMap['messages.reaction'];
type MessagesUpdate = BaileysEventMap['messages.update'];
type MessageReceiptUpdate = BaileysEventMap['message-receipt.update'];
type HistorySet = BaileysEventMap['messaging-history.set'];
type PresenceUpdate = BaileysEventMap['presence.update'];
type ChatsUpsert = BaileysEventMap['chats.upsert'];
type ChatsUpdate = BaileysEventMap['chats.update'];

/** Aggregated delivery/read state of an own message in a group. */
interface ReceiptState {
  groupJid: string;
  status: ReceiptStatus;
  /** userJids that have already received it (delivered). */
  delivered: Set<string>;
  /** userJids that have already read it. */
  read: Set<string>;
}

/** Order of statuses for "the most advanced wins". */
const STATUS_RANK: Record<ReceiptStatus, number> = { sent: 0, delivered: 1, read: 2 };

/** In-memory receipts cap (24/7 service) — avoids unbounded growth. */
const MAX_RECEIPTS = 1000;
/**
 * Cap on remembered message ids for dedup (history sync vs upsert). History
 * can dump months of conversation; without dedup, reprocessing would duplicate.
 */
const MAX_SEEN_IDS = 50_000;
/** A resend is requested seconds or minutes after sending: keeping the recent ones is enough. */
const MAX_ENVIADAS_RECENTES = 1000;
/** Window of received messages for quotes in busy chats. */
const MAX_RECEBIDAS_POR_CHAT = 400;
/** Reconnection: exponential backoff with a cap. */
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30_000;
const WA_WEB_VERSION_TIMEOUT_MS = 5_000;

/** Infers a document's mimetype from its extension, using the shared map; with no match, `application/octet-stream`. */
function inferDocumentMimetype(path: string): string {
  return MIME_BY_EXT[extname(path).toLowerCase()] ?? 'application/octet-stream';
}

const pexec = promisify(execFile);

/**
 * A WhatsApp voice note requires genuine OGG/Opus — sending another codec (mp3,
 * m4a...) with a forged opus mimetype makes the recipient's app fail to
 * decode (the generic download error it shows has nothing to do
 * with the network). Always re-encodes, even files that already claim to be .ogg, so as not to
 * trust the extension blindly.
 */
async function toOggOpus(inputPath: string): Promise<string> {
  const outPath = join(tmpdir(), `wac-audio-${randomUUID()}.ogg`);
  await pexec('ffmpeg', ['-y', '-i', inputPath, '-c:a', 'libopus', '-b:a', '32k', '-vn', outPath]);
  return outPath;
}

/** Translates a domain OutboundMedia into the content Baileys expects. */
function toMessageContent(media: OutboundMedia): AnyMessageContent {
  switch (media.kind) {
    case 'image':
      return { image: { url: media.path }, caption: media.caption };
    case 'document':
      return {
        document: { url: media.path },
        fileName: media.fileName,
        mimetype: media.mimetype ?? inferDocumentMimetype(media.path),
        caption: media.caption,
      };
    case 'audio':
      return { audio: { url: media.path }, ptt: true, mimetype: 'audio/ogg; codecs=opus' };
    case 'video':
      return { video: { url: media.path }, caption: media.caption };
    case 'gif':
      return { video: { url: media.path }, gifPlayback: true, caption: media.caption };
  }
}

/** Prefers the version published by WhatsApp Web without depending on the lookup to start. */
async function versaoWaWeb(): Promise<[number, number, number]> {
  const atual = await fetchLatestWaWebVersion({
    signal: AbortSignal.timeout(WA_WEB_VERSION_TIMEOUT_MS),
  });
  return atual.isLatest ? atual.version : DEFAULT_CONNECTION_CONFIG.version;
}

/**
 * Baileys adapter. It is the ONLY file that knows the lib — connection, QR,
 * reconnection, group discovery and translation of events to the domain.
 */
export class BaileysGateway implements WhatsAppGateway {
  private sock: WASocket | null = null;
  private readonly emitter = new EventEmitter();
  /** group jid -> name (subject). */
  private readonly groups = new Map<string, string>();
  /** targetId of my message -> aggregated delivery/read state (bounded LRU). */
  private readonly receipts = new Map<string, ReceiptState>();
  /**
   * Message ids already emitted (dedup between `messages.upsert` and history sync).
   * The collector writes append-only with no dedup on write, so the barrier lives
   * here: an id already seen = not re-emitted. Map (not Set) for FIFO eviction by cap.
   */
  private readonly seenIds = new Map<string, true>();
  private stopping = false;
  /** Consecutive reconnection attempts (reset on open) — feeds the backoff. */
  private reconnectAttempts = 0;
  /** Pairing code already requested on this socket (the QR rotates, the request does not repeat). */
  private pairCodeRequested = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** LID↔phone↔name map persisted in `<DATA_DIR>/.contacts.json`. */
  private readonly contacts: ContactStore;
  /**
   * Server-side poll registry (secret + options) in `<DATA_DIR>/.polls.json`.
   * Holds the `messageSecret` needed to decrypt votes; never exposed to the panel.
   */
  private readonly polls: PollStore;
  /**
   * Chat state (pinned/muted/archived/markedAsUnread) in `<DATA_DIR>/.chats.json`.
   * Reflects what the operator sets on the phone — READ-ONLY, we never call chatModify.
   */
  private readonly chatStates: ChatStateStore;
  /**
   * JIDs already subscribed in `presenceSubscribe` (we subscribe only ONCE per jid per
   * connection — re-subscribing floods the server). Cleared on every (re)connection.
   */
  private readonly presenceSubscribed = new Set<string>();
  /** Key of the last RECEIVED msg per chat — used for the "seen" of the humanized delivery. */
  private readonly lastIncomingKey = new Map<string, WAMessageKey>();
  /** Latest RECEIVED messages per chat (raw WAMessage) — to quote (`quoted`) when sending. */
  private readonly recebidasRecentes = new Map<string, WAMessage[]>();
  /** Content of the latest SENT messages, by id — answers Baileys' `getMessage`. */
  private readonly enviadasRecentes = new Map<string, NonNullable<WAMessage['message']>>();
  /** Renewal interval of "typing…" (WhatsApp expires the indicator in ~10 s). */
  private renovarComposingMs = 8000;
  /** How long a delivery waits for the reconnection to swap the socket before giving up on the bubble. */
  private esperaSocketMs = 15_000;
  /**
   * Resolves when the 1st `refreshGroups()` (loading the group names)
   * completes. Messages are only processed after that: in the initial boot
   * window `groups` is still empty and, since the folder slug derives from the group
   * NAME, a message with an unresolved name is written with the raw JID and FRAGMENTS the
   * group's history into a separate folder (slug `<jid>-g-us`). After the 1st
   * load the await is instantaneous.
   */
  private groupsReady: Promise<void>;
  private markGroupsReady: () => void = () => {};

  constructor(
    private readonly authDir: string,
    dataDir: string,
    private readonly pairNumber?: string,
  ) {
    this.contacts = new ContactStore(dataDir);
    this.polls = new PollStore(dataDir);
    this.chatStates = new ChatStateStore(dataDir);
    this.groupsReady = new Promise<void>((resolve) => {
      this.markGroupsReady = resolve;
    });
  }

  onMessage(handler: (message: InboundMessage) => void): void {
    this.emitter.on('message', handler);
  }

  onGroups(handler: (groups: GroupInfo[]) => void): void {
    this.emitter.on('groups', handler);
  }

  onStatus(handler: (status: GatewayStatus) => void): void {
    this.emitter.on('status', handler);
  }

  onReaction(handler: (reaction: InboundReaction) => void): void {
    this.emitter.on('reaction', handler);
  }

  onReceipt(handler: (receipt: InboundReceipt) => void): void {
    this.emitter.on('receipt', handler);
  }

  onPresence(handler: (presence: InboundPresence) => void): void {
    this.emitter.on('presence', handler);
  }

  onPoll(handler: (poll: InboundPoll) => void): void {
    this.emitter.on('poll', handler);
  }

  onPollVote(handler: (vote: InboundPollVote) => void): void {
    this.emitter.on('pollVote', handler);
  }

  onCall(handler: (call: InboundCall) => void): void {
    this.emitter.on('call', handler);
  }

  onEdit(handler: (edit: InboundEdit) => void): void {
    this.emitter.on('edit', handler);
  }

  onDelete(handler: (del: InboundDelete) => void): void {
    this.emitter.on('delete', handler);
  }

  async getAvatarUrl(jid: string): Promise<string | null> {
    if (!this.sock) return null;
    try {
      return (await this.sock.profilePictureUrl(jid, 'image')) ?? null;
    } catch {
      // Group without a photo or without permission → silently ignored.
      return null;
    }
  }

  async updateProfileName(nome: string): Promise<void> {
    if (!this.sock) throw new Error('Coletor não está conectado ao WhatsApp.');
    await this.sock.updateProfileName(nome);
  }

  async updateProfileStatus(recado: string): Promise<void> {
    if (!this.sock) throw new Error('Coletor não está conectado ao WhatsApp.');
    await this.sock.updateProfileStatus(recado);
  }

  async updateProfilePicture(path: string): Promise<void> {
    if (!this.sock) throw new Error('Coletor não está conectado ao WhatsApp.');
    // Baileys accepts `{ url }` (reads from disk) just like media sending.
    await this.sock.updateProfilePicture(this.sock.user?.id ?? '', { url: path });
  }

  async start(): Promise<void> {
    // Recovers the already-known contacts map (sidecar from previous runs).
    await this.contacts.load();
    // Recovers known polls (secret) — old votes still decrypt.
    await this.polls.load();
    await this.connect();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    await this.contacts.flush(); // ensures the last state of the map is on disk
    await this.polls.flush(); // ensures the poll registry is on disk
    await this.chatStates.flush(); // ensures the chat state is on disk
    this.sock?.end(undefined);
  }

  /** Normalized jid of the account ITSELF ("you yourself" chat) — null without a session. */
  selfJid(): string | null {
    return this.sock?.user?.id ? jidNormalizedUser(this.sock.user.id) : null;
  }

  /** The account's phone JID and LID (a group tag can use either); empty without a session. */
  selfJids(): string[] {
    const user = this.sock?.user as { id?: string; lid?: string } | undefined;
    return [user?.id, user?.lid].filter((j): j is string => !!j).map((j) => jidNormalizedUser(j));
  }

  async sendText(
    jid: string,
    text: string,
    mentions?: string[],
    meta?: MetaEnvio,
    citar?: string,
  ): Promise<void> {
    if (!this.sock) throw new Error('Coletor não está conectado ao WhatsApp.');
    const content = mentions?.length ? { text, mentions } : { text };
    const quoted = citar
      ? this.recebidasRecentes.get(jid)?.find((m) => m.key.id === citar)
      : undefined;
    if (citar && !quoted) {
      throw new RecusaEnvio('A mensagem a citar não está no histórico recente deste chat.');
    }
    const sent = await this.sock.sendMessage(jid, content, quoted ? { quoted } : undefined);
    this.echoSent(jid, sent, meta);
  }

  async checkNumber(number: string): Promise<{ exists: boolean; jid: string | null }> {
    if (!this.sock) throw new Error('Coletor não está conectado ao WhatsApp.');
    const [result] = (await this.sock.onWhatsApp(number)) ?? [];
    return result?.exists ? { exists: true, jid: result.jid } : { exists: false, jid: null };
  }

  async sendMedia(jid: string, media: OutboundMedia, meta?: MetaEnvio): Promise<void> {
    if (!this.sock) throw new Error('Coletor não está conectado ao WhatsApp.');
    if (media.kind !== 'audio') {
      const sent = await this.sock.sendMessage(jid, toMessageContent(media));
      this.echoSent(jid, sent, meta);
      return;
    }
    const oggPath = await toOggOpus(media.path);
    try {
      const ondas = await lerOndas(oggPath);
      const content = { ...toMessageContent({ ...media, path: oggPath }), ...ondas };
      const sent = await this.sock.sendMessage(jid, content);
      this.echoSent(jid, sent, meta);
    } finally {
      await unlink(oggPath).catch(() => {});
    }
  }

  async sendReaction(
    jid: string,
    key: { id: string; participant?: string; fromMe?: boolean },
    emoji: string,
  ): Promise<void> {
    if (!this.sock) throw new Error('Coletor não está conectado ao WhatsApp.');
    const targetKey: WAMessageKey = {
      remoteJid: jid,
      id: key.id,
      participant: key.participant,
      fromMe: key.fromMe ?? false,
    };
    await this.sock.sendMessage(jid, { react: { text: emoji, key: targetKey } });
    this.echoReaction(jid, targetKey, emoji);
  }

  async editText(jid: string, msgId: string, texto: string): Promise<void> {
    if (!this.sock) throw new Error('Coletor não está conectado ao WhatsApp.');
    await this.sock.sendMessage(jid, {
      text: texto,
      edit: { remoteJid: jid, id: msgId, fromMe: true },
    });
  }

  private lembrarRecebida(jid: string, wa: WAMessage): void {
    const lista = this.recebidasRecentes.get(jid) ?? [];
    lista.push(wa);
    if (lista.length > MAX_RECEBIDAS_POR_CHAT)
      lista.splice(0, lista.length - MAX_RECEBIDAS_POR_CHAT);
    this.recebidasRecentes.set(jid, lista);
  }

  async marcarLido(jid: string): Promise<void> {
    const key = this.lastIncomingKey.get(jid);
    if (!key || !this.sock) return;
    try {
      await this.sock.readMessages([key]);
    } catch {
      /* seen is best-effort */
    }
  }

  async sendPresence(estado: 'available' | 'unavailable'): Promise<void> {
    if (!this.sock) return;
    try {
      await this.sock.sendPresenceUpdate(estado);
    } catch {
      /* presence is best-effort */
    }
  }

  async entregarHumano(
    jid: string,
    plano: Passo[],
    signal?: AbortSignal,
    aoEnviar?: (enviados: number) => void,
    meta?: MetaEnvio,
  ): Promise<{ enviados: number; total: number; cancelado: boolean }> {
    if (!this.sock) throw new Error('Coletor não está conectado ao WhatsApp.');
    const total = plano.filter((p) => p.tipo === 'enviar').length;
    let enviados = 0;
    let cancelado = false;
    const dormir = (ms: number) => dormirAbortavel(ms, signal);
    // A delivery lasts minutes and the reconnection swaps `this.sock` midway: each
    // step resolves the socket on the spot, never keeping the one from the start.
    const presenca = async (p: 'composing' | 'paused') => {
      try {
        await this.sock?.sendPresenceUpdate(p, jid);
      } catch {
        /* a failing presence must not prevent the text */
      }
    };

    try {
      for (const passo of plano) {
        // Checked between steps and again right before each send: cancelling is
        // always "do not send the next one", never cutting a sendMessage already fired.
        if (signal?.aborted) {
          cancelado = true;
          break;
        }
        switch (passo.tipo) {
          case 'pausa':
            await presenca('paused');
            await dormir(passo.ms);
            break;
          case 'digitando': {
            // The indicator expires on its own: renew it while the step lasts.
            let restante = passo.ms;
            while (restante > 0 && !signal?.aborted) {
              await presenca('composing');
              const fatia = Math.min(restante, this.renovarComposingMs);
              await dormir(fatia);
              restante -= fatia;
            }
            break;
          }
          case 'enviar': {
            if (signal?.aborted) {
              cancelado = true;
              break;
            }
            try {
              const quoted = passo.citar
                ? this.recebidasRecentes.get(jid)?.find((m) => m.key.id === passo.citar)
                : undefined;
              const sent = await this.enviarBalao(jid, passo.texto, quoted, signal);
              if (!sent) {
                cancelado = true;
                break;
              }
              this.echoSent(jid, sent, meta);
              enviados += 1;
              aoEnviar?.(enviados);
            } catch (e) {
              const msg = e instanceof Error ? e.message : String(e);
              throw new Error(
                `entrega humanizada interrompida no balão ${enviados + 1}/${total} (${enviados} enviado(s)): ${msg}`,
              );
            }
            break;
          }
        }
        if (cancelado) break;
      }
    } finally {
      await presenca('paused');
    }
    return { enviados, total, cancelado };
  }

  /**
   * Socket ready to send. Without a socket (or with the one that just failed,
   * `diferenteDe`), waits for the reconnection to swap the object for up to
   * `esperaSocketMs`. `null` = the signal aborted while waiting.
   */
  private async socketAtual(
    signal?: AbortSignal,
    diferenteDe?: WASocket | null,
  ): Promise<WASocket | null> {
    const limite = Date.now() + this.esperaSocketMs;
    for (;;) {
      if (signal?.aborted) return null;
      const s = this.sock;
      if (s && s !== diferenteDe) return s;
      const resta = limite - Date.now();
      if (resta <= 0) throw new Error('Coletor não está conectado ao WhatsApp.');
      await dormirAbortavel(Math.min(100, resta), signal);
    }
  }

  /**
   * Sends a bubble through the current socket. Baileys throws "Connection Closed"
   * BEFORE writing to the websocket, so nothing went out: it waits for the new socket and
   * tries a second time. Any other error propagates. `null` = aborted without sending.
   */
  private async enviarBalao(
    jid: string,
    texto: string,
    quoted: WAMessage | undefined,
    signal?: AbortSignal,
  ): Promise<WAMessage | null> {
    const sock = await this.socketAtual(signal);
    if (!sock) return null;
    const opts = quoted ? { quoted } : undefined;
    try {
      return (await sock.sendMessage(jid, { text: texto }, opts)) ?? null;
    } catch (e) {
      if (!(e instanceof Error && e.message === 'Connection Closed')) throw e;
      const novo = await this.socketAtual(signal, sock);
      if (!novo) return null;
      return (await novo.sendMessage(jid, { text: texto }, opts)) ?? null;
    }
  }

  /**
   * `messages.reaction` does not reflect the reaction I send myself, so we
   * emit it through the normal flow (like echoSent) so it lands in reactions.jsonl.
   */
  private echoReaction(jid: string, targetKey: WAMessageKey, emoji: string): void {
    const groupName = this.groups.get(jid) ?? jid;
    const mapped = mapReaction(
      {
        key: targetKey,
        reaction: {
          text: emoji,
          key: { remoteJid: jid, fromMe: true },
          senderTimestampMs: Date.now(),
        },
      },
      groupName,
    );
    if (mapped) this.emitter.emit('reaction', mapped);
  }

  /**
   * Baileys echoes the sent message as type 'append' (which we ignore in
   * upsert). So we map and emit it ourselves, through the normal flow, so the
   * "You" bubble shows up in the panel.
   */
  /**
   * Content of a message sent by this process, by id. It is what
   * Baileys asks for (`getMessage`) when the recipient's device requests a
   * resend — common on first contact, where the encryption session did not
   * exist yet. Without it the message stays at "waiting for this message".
   */
  mensagemEnviada(key: { id?: string | null }): NonNullable<WAMessage['message']> | undefined {
    return key.id ? this.enviadasRecentes.get(key.id) : undefined;
  }

  private lembrarEnviada(sent: WAMessage | undefined): void {
    const id = sent?.key?.id;
    if (!id || !sent?.message) return;
    this.enviadasRecentes.set(id, sent.message);
    if (this.enviadasRecentes.size > MAX_ENVIADAS_RECENTES) {
      const maisAntiga = this.enviadasRecentes.keys().next().value;
      if (maisAntiga !== undefined) this.enviadasRecentes.delete(maisAntiga);
    }
  }

  private echoSent(jid: string, sent: WAMessage | undefined, meta?: MetaEnvio): void {
    this.lembrarEnviada(sent);
    if (!sent || !this.sock) return;
    const groupName = this.groups.get(jid) ?? jid;
    const mapped = mapMessage(sent, this.sock, groupName);
    // Only here do we know the send came from this process — mark before dedup/emission.
    if (mapped) this.emitMessageDeduped({ ...mapped, origem: 'coletor', ...(meta ?? {}) });
  }

  /**
   * Emits a normalized message exactly once per `id`. Dedup barrier
   * shared by upsert/history/echo — the collector writes append-only with no
   * dedup on write, so not re-emitting is what avoids duplicate lines.
   */
  private emitMessageDeduped(msg: InboundMessage): void {
    if (this.seenIds.has(msg.id)) return;
    this.seenIds.set(msg.id, true);
    if (this.seenIds.size > MAX_SEEN_IDS) {
      const oldest = this.seenIds.keys().next().value;
      if (oldest !== undefined) this.seenIds.delete(oldest);
    }
    this.emitter.emit('message', msg);
  }

  private async connect(): Promise<void> {
    // Turns off the previous socket (avoids orphaned listeners/connections on every reconnection).
    if (this.sock) {
      try {
        this.sock.ev.removeAllListeners('connection.update');
        this.sock.ev.removeAllListeners('messages.upsert');
        this.sock.ev.removeAllListeners('messages.reaction');
        this.sock.ev.removeAllListeners('messages.update');
        this.sock.ev.removeAllListeners('message-receipt.update');
        this.sock.ev.removeAllListeners('contacts.upsert');
        this.sock.ev.removeAllListeners('contacts.update');
        this.sock.ev.removeAllListeners('lid-mapping.update');
        this.sock.ev.removeAllListeners('messaging-history.set');
        // Foundation listeners added in connect() — mandatory pair in
        // teardown, otherwise a listener leaks on every reconnection.
        this.sock.ev.removeAllListeners('call');
        this.sock.ev.removeAllListeners('groups.update');
        this.sock.ev.removeAllListeners('group-participants.update');
        this.sock.ev.removeAllListeners('chats.upsert');
        this.sock.ev.removeAllListeners('chats.update');
        this.sock.ev.removeAllListeners('chats.delete');
        this.sock.ev.removeAllListeners('presence.update');
        this.sock.ev.removeAllListeners('blocklist.set');
        this.sock.ev.removeAllListeners('blocklist.update');
        this.sock.ev.removeAllListeners('creds.update');
        this.sock.end(undefined);
      } catch {
        // socket already dead — carry on
      }
    }
    // New connection = new presence subscriptions (the server does not remember the old ones).
    this.presenceSubscribed.clear();
    const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
    const version = await versaoWaWeb();
    const sock = makeWASocket({
      version,
      auth: state,
      logger: baileysLogger,
      markOnlineOnConnect: false,
      // Resend requested by the recipient: Baileys re-encrypts the original.
      getMessage: async (key) => this.mensagemEnviada(key),
    });
    this.sock = sock;

    // Headless pairing by code: the request is made on the first QR that arrives
    // (see onConnectionUpdate). New socket = request released again.
    this.pairCodeRequested = false;

    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', (update) => this.onConnectionUpdate(update));
    sock.ev.on('messages.upsert', (upsert) => {
      void this.onMessagesUpsert(upsert).catch((err) =>
        logger.error({ err }, 'Falha ao processar messages.upsert.'),
      );
    });
    sock.ev.on('messages.reaction', (reactions) => this.onMessagesReaction(reactions));
    sock.ev.on('messages.update', (updates) => this.onMessagesUpdate(updates));
    sock.ev.on('message-receipt.update', (updates) => this.onMessageReceiptUpdate(updates));

    // --- Contact capture (LID↔phone↔name map) ---
    sock.ev.on('contacts.upsert', (contacts) => {
      for (const c of contacts) this.contacts.mergeContact(c);
    });
    sock.ev.on('contacts.update', (updates) => {
      for (const c of updates) this.contacts.mergeContact(c);
    });
    // Direct LID↔phone link published by the lib.
    sock.ev.on('lid-mapping.update', (m) => {
      if (m?.lid && m?.pn) this.contacts.mergeLidPn(m.lid, m.pn);
    });
    // History sync also brings contacts and LID/PN mappings — and the message
    // archive, which we now index through the same path as upsert (dedup by id).
    sock.ev.on(
      'messaging-history.set',
      ({ contacts, lidPnMappings, messages, progress, isLatest, syncType }) => {
        for (const c of contacts ?? []) this.contacts.mergeContact(c);
        for (const m of lidPnMappings ?? []) {
          if (m?.lid && m?.pn) this.contacts.mergeLidPn(m.lid, m.pn);
        }
        logger.info(
          {
            count: messages?.length ?? 0,
            progress: progress ?? null,
            isLatest: isLatest ?? null,
            syncType: syncType ?? null,
          },
          '📜 History sync recebido.',
        );
        void this.onHistorySet(messages).catch((err) =>
          logger.error({ err }, 'Falha ao processar history sync.'),
        );
      },
    );

    // --- Foundation listeners (following waves) — for now they only log/persist the minimum ---
    sock.ev.on('call', (calls) => this.onCallEvent(calls));
    sock.ev.on('groups.update', (updates) => {
      for (const g of updates) logger.debug({ id: g.id, subject: g.subject }, '👥 groups.update');
    });
    sock.ev.on('group-participants.update', (ev) => {
      logger.debug(
        { id: ev.id, action: ev.action, count: ev.participants?.length ?? 0 },
        '👥 group-participants.update',
      );
    });
    sock.ev.on('chats.upsert', (chats) => this.onChatsUpsert(chats));
    sock.ev.on('chats.update', (updates) => this.onChatsUpdate(updates));
    sock.ev.on('chats.delete', (ids) => {
      logger.debug({ count: ids.length }, '💬 chats.delete');
      for (const id of ids) {
        // Tries to resolve the slug as a group (subject) or DM — uses the group name
        // if known; otherwise derives the slug from the jid directly.
        const slug = this.groups.has(id)
          ? this.slugFromJid(id)
          : isDirectJid(id)
            ? resolveConversation(id, id, null).conversationSlug
            : this.slugFromJid(id);
        this.chatStates.delete(slug);
      }
    });
    sock.ev.on('presence.update', (p) => this.onPresenceUpdate(p));
    sock.ev.on('blocklist.set', (b) =>
      logger.debug({ count: b.blocklist?.length ?? 0 }, '🚫 blocklist.set'),
    );
    sock.ev.on('blocklist.update', (b) =>
      logger.debug({ type: b.type, count: b.blocklist?.length ?? 0 }, '🚫 blocklist.update'),
    );
  }

  /**
   * Derives the conversationSlug of a group JID using the known name (subject).
   * For groups without a name in memory, the jid's own slug as a fallback.
   */
  private slugFromJid(jid: string): string {
    const name = this.groups.get(jid);
    if (name) {
      const { conversationSlug } = resolveConversation(jid, name, null);
      return conversationSlug;
    }
    // Fallback — uses the raw jid (rare: group whose subject is not loaded yet).
    const { conversationSlug } = resolveConversation(jid, jid, null);
    return conversationSlug;
  }

  /**
   * Extracts the state flags from a Baileys chat object and writes them to the sidecar.
   * READ-ONLY — never calls chatModify nor changes anything on WhatsApp.
   *
   * Relevant fields (proto.IConversation, inherited by Chat):
   *   pinned: number|null  — pin timestamp (truthy = pinned)
   *   archived: boolean|null
   *   muteEndTime: number|Long|null  — epoch in seconds (0 or in the past = not muted)
   *   markedAsUnread: boolean|null
   */
  private applyChatState(
    jid: string,
    chat: {
      pinned?: number | null;
      archived?: boolean | null;
      muteEndTime?: number | { toNumber(): number } | null;
      markedAsUnread?: boolean | null;
      conversationTimestamp?: number | { toNumber(): number } | null;
    },
  ): void {
    if (!jid) return;

    const slug = isDirectJid(jid)
      ? resolveConversation(jid, jid, null).conversationSlug
      : this.slugFromJid(jid);

    const nowSec = Math.floor(Date.now() / 1000);
    const pinnedTs = typeof chat.pinned === 'number' ? chat.pinned : null;
    const muteRaw = chat.muteEndTime;
    const muteEndSec =
      muteRaw == null ? 0 : typeof muteRaw === 'number' ? muteRaw : muteRaw.toNumber();

    const convRaw = chat.conversationTimestamp;
    const lastActivity =
      convRaw == null ? undefined : typeof convRaw === 'number' ? convRaw : convRaw.toNumber();

    this.chatStates.upsert(slug, {
      pinned: Boolean(pinnedTs),
      pinnedAt: pinnedTs ?? null,
      muted: muteEndSec > nowSec,
      archived: Boolean(chat.archived),
      markedAsUnread: Boolean(chat.markedAsUnread),
      // Only writes when the event carried the timestamp (otherwise preserves the previous one).
      ...(lastActivity !== undefined ? { lastActivity } : {}),
    });
  }

  /**
   * `chats.upsert` — initial list of conversations delivered at boot (sync).
   * Each item is a full Chat; we capture the state flags.
   */
  private onChatsUpsert(chats: ChatsUpsert): void {
    logger.debug({ count: chats.length }, '💬 chats.upsert');
    for (const chat of chats) {
      if (!chat.id) continue;
      this.applyChatState(chat.id, chat);
    }
    void this.chatStates.flush();
  }

  /**
   * `chats.update` — delta of changed properties (pin/unpin, mute, archive...).
   * The object may carry only the fields that changed (Partial<Chat>), so we
   * merge with the previous state via `upsert` (which preserves absent fields).
   */
  private onChatsUpdate(updates: ChatsUpdate): void {
    logger.debug({ count: updates.length }, '💬 chats.update');
    for (const update of updates) {
      if (!update.id) continue;
      // Only applies the fields that came in the update (the others keep their previous value).
      const partial: {
        pinned?: number | null;
        archived?: boolean | null;
        muteEndTime?: number | { toNumber(): number } | null;
        markedAsUnread?: boolean | null;
      } = {};
      if ('pinned' in update) partial.pinned = update.pinned ?? null;
      if ('archived' in update) partial.archived = update.archived ?? null;
      if ('muteEndTime' in update) partial.muteEndTime = update.muteEndTime as number | null;
      if ('markedAsUnread' in update) partial.markedAsUnread = update.markedAsUnread ?? null;
      const comTimestamp = 'conversationTimestamp' in update;

      // If no state field arrived, ignore (may be timestamp/lastMsg only).
      const hasState =
        'pinned' in update ||
        'archived' in update ||
        'muteEndTime' in update ||
        'markedAsUnread' in update;
      if (!hasState && !comTimestamp) continue;

      this.applyChatState(update.id, {
        ...partial,
        ...(comTimestamp ? { conversationTimestamp: update.conversationTimestamp } : {}),
      });
    }
  }

  /**
   * Call events (`call`). READ-ONLY: normalizes through the mapper and emits to the
   * domain (the collector writes to calls.jsonl, dedup by callId on read). The
   * status evolves over the call (offer→ringing→accept/reject/timeout/
   * terminate) — we emit every transition; the reader applies "last wins".
   * Same filter rule as the rest of the pipeline (@g.us groups + DMs).
   */
  private onCallEvent(calls: WACallEvent[]): void {
    for (const c of calls) {
      const mapped = mapCall(c);
      if (!mapped) continue;
      if (!(mapped.chatJid.endsWith('@g.us') || isDirectJid(mapped.chatJid))) continue;
      // In a group, the readable name is the known subject; it overrides the fallback.
      const conv = resolveConversation(
        mapped.chatJid,
        this.groups.get(mapped.chatJid) ?? mapped.chatJid,
        null,
      );
      this.emitter.emit('call', {
        ...mapped,
        conversationSlug: conv.conversationSlug,
      } satisfies InboundCall);
    }
  }

  /**
   * `presence.update` (typing/recording/online/last seen). READ-ONLY:
   * normalizes through the mapper and emits to the domain (the collector writes to the
   * volatile sidecar). Filters groups/DMs like the rest of the pipeline; does not log in a flood.
   */
  private onPresenceUpdate(p: PresenceUpdate): void {
    const jid = p.id;
    if (!jid || !(jid.endsWith('@g.us') || isDirectJid(jid))) return;
    const mapped = mapPresence(jid, this.groups.get(jid) ?? jid, p.presences);
    if (mapped) this.emitter.emit('presence', mapped);
  }

  /**
   * Subscribes to RECEIVE a jid's presence (`presenceSubscribe`). Discreet
   * and idempotent: subscribes only once per jid per connection. Best-effort — failure
   * (invalid jid/no permission) is swallowed. Does not send/change anything on the account.
   */
  private subscribePresence(jid: string): void {
    const sock = this.sock;
    if (!sock) return;
    if (!(jid.endsWith('@g.us') || isDirectJid(jid))) return;
    if (this.presenceSubscribed.has(jid)) return;
    this.presenceSubscribed.add(jid);
    sock.presenceSubscribe(jid).catch(() => {
      // No permission / invalid jid — unmark so it can be retried next time.
      this.presenceSubscribed.delete(jid);
    });
  }

  /**
   * `messages.update` brings the aggregated numeric `status` (mostly in 1:1, but
   * it also gives the general pulse in a group). We use it for the message's "macro" status.
   */
  private onMessagesUpdate(updates: MessagesUpdate): void {
    for (const { key, update } of updates) {
      const jid = key.remoteJid;
      const id = key.id;
      // Group (@g.us) and 1:1 DM — the bulk of support is DM, it cannot be lost.
      if (!jid || !id || !(jid.endsWith('@g.us') || isDirectJid(jid))) continue;

      // Revocation ("deleted for everyone"): Baileys decodes the protocolMessage
      // REVOKE and re-emits it here with messageStubType = REVOKE and message = null. The
      // key.id is already that of the ORIGINAL message (the lib swaps it). It applies to any
      // author (not only fromMe), so we handle it BEFORE the receipt gate.
      if (update.messageStubType === WAMessageStubType.REVOKE) {
        this.handleRevoke(jid, id, key);
        continue;
      }

      // Edit: Baileys re-emits with update.message = { editedMessage: {...} }.
      // key.id is the original's. Applies to any author.
      if (update.message) {
        const content = update.message as proto.IMessage;
        if (content.editedMessage || content.protocolMessage?.editedMessage) {
          this.handleEdit(jid, id, content);
          continue;
        }
      }

      if (!key.fromMe) continue; // from here on, only receipts of messages that I sent
      const status = mapStatusCode(update.status);
      if (!status) continue;
      this.bumpReceiptStatus(jid, id, status);
      this.emitReceipt(jid, id);
    }
  }

  /**
   * Emits the revocation of a message (id = original message). The collector
   * writes to deletes.jsonl; the read hides the content and marks it "deleted".
   */
  private handleRevoke(jid: string, targetId: string, key: { participant?: string | null }): void {
    const conv = resolveConversation(jid, this.groups.get(jid) ?? jid, null);
    this.emitter.emit('delete', {
      targetId,
      chatJid: jid,
      isDirect: conv.isDirect,
      conversationSlug: conv.conversationSlug,
      by: key.participant || (isDirectJid(jid) ? jid : null),
      timestamp: new Date(),
    } satisfies InboundDelete);
  }

  /**
   * Emits the edit of a message (id = original message) with the new text. If
   * the edit carries no interpretable text (only swapped media), it ignores it.
   */
  private handleEdit(jid: string, targetId: string, content: proto.IMessage): void {
    const newText = editedTextFrom(content);
    if (newText === null) return;
    const conv = resolveConversation(jid, this.groups.get(jid) ?? jid, null);
    this.emitter.emit('edit', {
      targetId,
      chatJid: jid,
      isDirect: conv.isDirect,
      conversationSlug: conv.conversationSlug,
      newText,
      timestamp: new Date(),
    } satisfies InboundEdit);
  }

  /**
   * `message-receipt.update` brings the receipt PER participant. It is the only source
   * of "read by N" in a group: `readTimestamp` = read, `receiptTimestamp` = received.
   */
  private onMessageReceiptUpdate(updates: MessageReceiptUpdate): void {
    for (const { key, receipt } of updates) {
      if (!key.fromMe) continue;
      const jid = key.remoteJid;
      const id = key.id;
      // Group (@g.us) and 1:1 DM. In a DM the reader is the DM's own contact, so
      // `userJid` may come empty — we fall back to `remoteJid` as the sole reader.
      if (!jid || !id || !(jid.endsWith('@g.us') || isDirectJid(jid))) continue;
      const state = this.ensureReceiptState(jid, id);
      const user = receipt.userJid ?? (isDirectJid(jid) ? jid : undefined);
      if (!user) continue;
      if (toMillis(receipt.readTimestamp) > 0 || toMillis(receipt.playedTimestamp) > 0) {
        state.read.add(user);
        state.delivered.add(user);
        this.bumpReceiptStatus(jid, id, 'read');
      } else if (toMillis(receipt.receiptTimestamp) > 0) {
        state.delivered.add(user);
        this.bumpReceiptStatus(jid, id, 'delivered');
      }
      this.emitReceipt(jid, id);
    }
  }

  private ensureReceiptState(jid: string, id: string): ReceiptState {
    let state = this.receipts.get(id);
    if (!state) {
      state = { groupJid: jid, status: 'sent', delivered: new Set(), read: new Set() };
      this.receipts.set(id, state);
      // Evict the oldest when it exceeds the cap (Map preserves insertion order).
      if (this.receipts.size > MAX_RECEIPTS) {
        const oldest = this.receipts.keys().next().value;
        if (oldest !== undefined) this.receipts.delete(oldest);
      }
    }
    return state;
  }

  private bumpReceiptStatus(jid: string, id: string, status: ReceiptStatus): void {
    const state = this.ensureReceiptState(jid, id);
    if (STATUS_RANK[status] > STATUS_RANK[state.status]) state.status = status;
  }

  private emitReceipt(jid: string, id: string): void {
    const state = this.receipts.get(id);
    if (!state) return;
    // In a DM the slug is `dm-<handle>` (not `slugify(jid)`); resolveConversation
    // unifies group and DM. The DM's groupName falls back to the handle when there is no pushName.
    const conv = resolveConversation(jid, this.groups.get(jid) ?? jid, null);
    this.emitter.emit('receipt', {
      groupJid: jid,
      groupName: conv.groupName,
      isDirect: conv.isDirect,
      conversationSlug: conv.conversationSlug,
      targetId: id,
      status: state.status,
      readBy: state.read.size,
      deliveredBy: state.delivered.size,
      readByJids: [...state.read],
      deliveredByJids: [...state.delivered],
      timestamp: new Date(),
    } satisfies InboundReceipt);
  }

  private onMessagesReaction(reactions: MessagesReaction): void {
    for (const item of reactions) {
      const jid = item.key.remoteJid;
      if (!jid || !(jid.endsWith('@g.us') || isDirectJid(jid))) continue; // groups and DMs
      const groupName = this.groups.get(jid) ?? jid;
      const mapped = mapReaction(item, groupName);
      if (mapped) this.emitter.emit('reaction', mapped);
    }
  }

  private onConnectionUpdate(update: ConnectionUpdate): void {
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      logger.info('📲 Escaneie o QR code abaixo (WhatsApp › Aparelhos conectados):');
      qrcode.generate(qr, { small: true });
      this.requestPairCodeOnce();
    }
    if (connection === 'open') {
      logger.info('✅ Conectado ao WhatsApp.');
      this.reconnectAttempts = 0; // stable connection → resets the backoff
      void this.refreshGroups();
    }
    // `logged_out` distinguishes, for the panel and external watchers, the
    // invalidated session (requires re-pairing) from the transient drop that reconnects by itself.
    let effective: string | undefined = connection;
    if (connection === 'close' && this.onClose(lastDisconnect)) {
      effective = 'logged_out';
    }
    // Publishes the state to the panel (the QR shows up in the browser too).
    if (effective || qr) {
      this.emitter.emit('status', {
        connection: effective,
        qr: qr ?? null,
      } satisfies GatewayStatus);
    }
  }

  /**
   * Headless pairing by code (screenless server, e.g. the cloud). Only fires
   * when the server emitted a QR — that is, when there is NO authenticated session.
   * Requesting the code on top of an already-paired session (via the panel's QR, or on the
   * reconnection right after pairing) makes the server invalidate it: the history
   * even loads and then the session drops with loggedOut. A `creds.registered`
   * flag is not a usable guard here — it does not reflect pairing
   * by QR. Without PAIR_NUMBER, the flow is QR only.
   */
  private requestPairCodeOnce(): void {
    if (!this.pairNumber || this.pairCodeRequested || !this.sock) return;
    this.pairCodeRequested = true;
    this.sock
      .requestPairingCode(this.pairNumber)
      .then((code) =>
        logger.info(
          { code },
          '🔗 Código de pareamento — WhatsApp › Aparelhos conectados › Conectar com número de telefone',
        ),
      )
      .catch((err) => logger.error({ err }, 'Falha ao gerar código de pareamento (use o QR).'));
  }

  /** Handles the connection drop. Returns true when the session was invalidated. */
  private onClose(lastDisconnect: ConnectionUpdate['lastDisconnect']): boolean {
    if (this.stopping) return false;
    const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } })?.output
      ?.statusCode;
    if (statusCode === DisconnectReason.loggedOut) {
      logger.error(
        '⚠️  Sessão invalidada pelo servidor. Arquivando credenciais e voltando ao modo de pareamento (QR no painel /config).',
      );
      void this.repair();
      return true;
    }
    // Exponential backoff with a cap + jitter — avoids a tight reconnection loop.
    const base = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** this.reconnectAttempts);
    const delayMs = Math.floor(base / 2 + (base / 2) * Math.random());
    this.reconnectAttempts += 1;
    logger.warn(
      { statusCode, delayMs, attempt: this.reconnectAttempts },
      '🔁 Conexão caiu. Reconectando com backoff...',
    );
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delayMs);
    return false;
  }

  /**
   * Invalidated session: archives the dead credentials and reconnects without them —
   * Baileys enters pairing mode and the new QR reaches the panel.
   * Reconnecting with the old credentials would be useless (the server rejects them).
   */
  private async repair(): Promise<void> {
    try {
      const backup = await archiveAuthDir(this.authDir);
      if (backup) logger.warn({ backup }, '🗄️  Credenciais antigas arquivadas.');
      await this.connect();
    } catch (err) {
      logger.error({ err }, 'Falha ao voltar ao modo de pareamento após logout.');
    }
  }

  private async onMessagesUpsert(upsert: MessagesUpsert): Promise<void> {
    // Backfill observability: logs the RAW arrival of the history sync
    // notification (the phone's response to fetchMessageHistory), before
    // any filter — separates "phone did not respond" from "response discarded".
    for (const wa of upsert.messages) {
      const hs = wa.message?.protocolMessage?.historySyncNotification;
      if (hs) {
        logger.info(
          { syncType: hs.syncType ?? null, upsertType: upsert.type },
          '📥 historySyncNotification recebida.',
        );
      }
    }
    if (upsert.type !== 'notify') return; // real time only (ignores history)
    // Wait for the group names to load: without that the slug would come from the raw JID and
    // fragment the group's history (see groupsReady). Instantaneous after the 1st.
    await this.groupsReady;
    const sock = this.sock;
    if (!sock) return;
    for (const wa of upsert.messages) {
      const jid = wa.key.remoteJid;
      if (!wa.key.fromMe && jid) {
        this.lastIncomingKey.set(jid, wa.key);
        this.lembrarRecebida(jid, wa);
      }
      // Collects groups (@g.us) and DMs (1:1 contact); ignores broadcast/status and the like.
      if (!jid || !(jid.endsWith('@g.us') || isDirectJid(jid))) continue;
      // Active chat (a message arrived in real time) → starts receiving its presence.
      this.subscribePresence(jid);
      this.captureSenderFromMessage(wa);
      const groupName = this.groups.get(jid) ?? jid;
      // Poll: registers (secret + options) and emits the definition for tallying.
      this.handlePoll(wa, groupName);
      // Poll vote: decrypts and emits (the pollUpdateMessage does not become a bubble).
      if (this.handlePollVote(wa, groupName)) continue;
      const mapped = mapMessage(wa, sock, groupName);
      if (mapped) this.emitMessageDeduped(mapped);
    }
  }

  /**
   * History sync (`messaging-history.set`) dumps months of conversation on the first
   * pairing. We index those messages through the same path as upsert: same
   * filter rule (@g.us groups + DMs), normalization via the mapper and dedup by id
   * (it does not duplicate what already came in real time nor what is already in the jsonl). Media
   * download is best-effort — the mapper already builds the descriptor and the collector
   * decides; if history media does not download, the record goes without a file.
   */
  private async onHistorySet(messages: HistorySet['messages']): Promise<void> {
    const sock = this.sock;
    if (!sock || !messages?.length) return;
    // Same reason as real time: without the names loaded the slug comes from the raw JID.
    await this.groupsReady;
    for (const wa of messages) {
      const jid = wa.key?.remoteJid;
      if (!jid || !(jid.endsWith('@g.us') || isDirectJid(jid))) continue;
      this.captureSenderFromMessage(wa);
      const groupName = this.groups.get(jid) ?? jid;
      // Same rule as real time: registers polls and tallies votes from the archive.
      this.handlePoll(wa, groupName);
      if (this.handlePollVote(wa, groupName)) continue;
      const mapped = mapMessage(wa, sock, groupName);
      if (mapped) this.emitMessageDeduped(mapped);
    }
  }

  /**
   * Detects a poll creation (`pollCreationMessage*`): registers the secret +
   * options in the PollStore (server-side, to decrypt votes later) and emits the
   * normalized definition for the collector to persist polls.jsonl (without the secret).
   * Idempotent — re-registering the same poll does no harm.
   */
  private handlePoll(wa: WAMessage, groupName: string): void {
    const result = mapPoll(wa, groupName);
    if (!result) return;
    const { poll, secretB64, creatorJid } = result;
    const options: Record<string, string> = {};
    for (const o of poll.options) options[o.hash] = o.name;
    this.polls.set(poll.pollMsgId, { creatorJid, secretB64, options });
    this.emitter.emit('poll', poll);
  }

  /**
   * Detects a vote (`pollUpdateMessage`): fetches the poll's secret from the
   * PollStore, decrypts the vote with `decryptPollVote` and emits the options (by
   * hash). Baileys 7.x does NOT decrypt votes on its own (the automatic path is
   * commented out in the lib), so we do it manually here. Returns true if the
   * message WAS a vote (must not become a bubble). A re-vote overwrites the previous one.
   */
  private handlePollVote(wa: WAMessage, groupName: string): boolean {
    const content = normalizeMessageContent(wa.message);
    if (!content || getContentType(content) !== 'pollUpdateMessage') return false;
    const update = content.pollUpdateMessage;
    const creationKey = update?.pollCreationMessageKey;
    const pollMsgId = creationKey?.id;
    const vote = update?.vote;
    if (!pollMsgId || !vote || !wa.key.remoteJid) return true; // it was a vote, but incomplete

    const entry = this.polls.get(pollMsgId);
    if (!entry) {
      // Unknown poll (created before the collector existed / secret lost).
      logger.warn({ pollMsgId }, '🗳️  Voto de enquete sem secret conhecido — ignorado.');
      return true;
    }

    const meId = this.sock?.user?.id ? jidNormalizedUser(this.sock.user.id) : undefined;
    const voterJid = getKeyAuthor(wa.key, meId);
    const pollCreatorJid = getKeyAuthor(creationKey, meId);
    try {
      const decrypted = decryptPollVote(vote, {
        pollEncKey: Buffer.from(entry.secretB64, 'base64'),
        pollCreatorJid,
        pollMsgId,
        voterJid,
      });
      const selectedHashes = (decrypted.selectedOptions ?? []).map((opt) =>
        Buffer.from(opt).toString(),
      );
      const conv = resolveConversation(wa.key.remoteJid, groupName, wa.pushName);
      const mapped: InboundPollVote = {
        pollMsgId,
        groupJid: wa.key.remoteJid,
        isDirect: conv.isDirect,
        conversationSlug: conv.conversationSlug,
        voter: voterJid,
        voterName: wa.pushName?.trim() || voterJid.split('@')[0] || 'desconhecido',
        selectedHashes,
        timestamp: new Date(toMillis(wa.messageTimestamp) * 1000),
      };
      this.emitter.emit('pollVote', mapped);
    } catch (err) {
      logger.warn({ err, pollMsgId }, '🗳️  Falha ao decifrar voto de enquete.');
    }
    return true;
  }

  /**
   * Every group message carries the sender's LID (`key.participant`) and real phone
   * (`key.participantAlt`) — the richest source of real-time mapping. In a DM,
   * `remoteJid`/`remoteJidAlt` play the same role. The
   * `pushName` gives the name. Without this, someone who only posts (and vanishes) would be left without a phone.
   */
  private captureSenderFromMessage(wa: WAMessage): void {
    if (wa.key.fromMe) return;
    const key = wa.key;
    const name = wa.pushName?.trim() || undefined;
    // In a group: participant(+Alt). In a DM: remoteJid(+Alt).
    const primary = key.participant || (isDirectJid(key.remoteJid ?? '') ? key.remoteJid : null);
    const alt = key.participant ? key.participantAlt : key.remoteJidAlt;
    const lid = pickByKind(primary, alt, 'lid');
    const phone = pickByKind(primary, alt, 'phone');
    if (lid || phone) this.contacts.merge({ lid, phone, name });
  }

  /** Real phone of a user-part (LID→phone) via the contacts sidecar. */
  phoneOfContact(userPart: string): string | null {
    return this.contacts.phoneOf(userPart);
  }

  /** Last known activity (unix s) of a chat, from the state sidecar. */
  lastActivityOf(slug: string): number | null {
    return this.chatStates.get(slug)?.lastActivity ?? null;
  }

  /**
   * Asks the phone for the history PRIOR to the anchor (on-demand history sync).
   * The response arrives asynchronously via messaging-history.set (dedup by id
   * already protects against duplicates). Returns false without a live socket.
   */
  async fetchHistoryBefore(
    jid: string,
    ancora: { id: string; timestampMs: number; fromMe: boolean; sender: string },
  ): Promise<boolean> {
    const sock = this.sock;
    if (!sock) return false;
    const key: WAMessageKey = { remoteJid: jid, id: ancora.id, fromMe: ancora.fromMe };
    if (jid.endsWith('@g.us') && !ancora.fromMe && ancora.sender.includes('@')) {
      key.participant = ancora.sender;
    }
    // The protocol field is oldestMsgTimestampMs — MILLISECONDS. In seconds
    // the phone looks for the anchor around 1970 and silently ignores the request.
    await sock.fetchMessageHistory(50, key, ancora.timestampMs);
    return true;
  }

  async refreshGroups(): Promise<void> {
    const sock = this.sock;
    if (!sock) {
      this.markGroupsReady();
      return;
    }
    try {
      const all = await sock.groupFetchAllParticipating();
      this.groups.clear();
      for (const meta of Object.values(all)) {
        this.groups.set(meta.id, meta.subject || meta.id);
        // Participants bring id/lid/phoneNumber/notify — feeds the map.
        for (const p of meta.participants ?? []) this.contacts.mergeContact(p);
      }
      logger.info({ count: this.groups.size }, '👥 Grupos carregados.');
      const list: GroupInfo[] = [...this.groups.entries()].map(([id, name]) => ({ id, name }));
      this.emitter.emit('groups', list);
      // Tries to resolve missing phones (LID -> PN) from the mapping base.
      void this.resolveMissingPhones();
    } catch (err) {
      logger.error({ err }, 'Falha ao buscar a lista de grupos.');
    }
    // Releases message processing even if the fetch fails (idempotent):
    // holding forever would block collection. Without a name, it falls back to the earlier behavior.
    this.markGroupsReady();
    void this.contacts.flush();
  }

  /**
   * For contacts we only know by LID, tries to discover the real phone
   * via `signalRepository.lidMapping.getPNForLID`. It is best-effort: the lib may not
   * have the link, in which case the contact stays marked without a phone in the panel.
   */
  private async resolveMissingPhones(): Promise<void> {
    const sock = this.sock;
    if (!sock) return;
    const store = sock.signalRepository?.lidMapping;
    if (!store) return;
    for (const lid of this.contacts.lidsWithoutPhone()) {
      try {
        const pn = await store.getPNForLID(`${lid}@lid`);
        if (pn) this.contacts.mergeLidPn(`${lid}@lid`, pn);
      } catch {
        // link unavailable — carry on (contact stays without a resolved phone)
      }
    }
    void this.contacts.flush();
  }
}

/**
 * Classifies a pair of JIDs (primary/alt) and returns the user-part of the requested type.
 * In a LID group, `participant` is `@lid` and `participantAlt` is `@s.whatsapp.net`
 * (or vice versa) — so we look at both and choose by suffix.
 */
function pickByKind(
  a: string | null | undefined,
  b: string | null | undefined,
  kind: 'lid' | 'phone',
): string | undefined {
  const want = kind === 'lid' ? '@lid' : '@s.whatsapp.net';
  for (const jid of [a, b]) {
    if (jid?.endsWith(want)) return (jid.split('@')[0] ?? '').split(':')[0] || undefined;
  }
  return undefined;
}
