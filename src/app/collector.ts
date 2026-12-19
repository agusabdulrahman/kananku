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

import { Readable } from 'node:stream';
import type { GroupConfig } from '../config/groups.js';
import type {
  CallRecord,
  DeleteRecord,
  EditRecord,
  InboundCall,
  InboundDelete,
  InboundEdit,
  InboundMessage,
  InboundPoll,
  InboundPollVote,
  InboundPresence,
  InboundReaction,
  InboundReceipt,
  MessageRecord,
  PollRecord,
  PollVoteRecord,
  ReactionRecord,
  ReceiptRecord,
} from '../core/message.js';
import type { MessageStore } from '../core/ports.js';
import { logger } from '../logger.js';
import { mediaFileName, slugForGroup } from '../storage/paths.js';
import type { PresenceStore } from '../storage/presenceStore.js';

/**
 * Orchestrates the flow of a message: filters monitored groups, downloads the media
 * (with dedup) and writes the record. Depends only on the ports — never on Baileys.
 */
export class Collector {
  constructor(
    private readonly store: MessageStore,
    private readonly groups: GroupConfig,
    private readonly presence: PresenceStore,
  ) {}

  async handle(msg: InboundMessage): Promise<void> {
    // DMs are always collected; groups only when marked (opt-in).
    if (!msg.isDirect && !this.groups.isWatched(msg.groupJid)) return;

    const slug = msg.conversationSlug;
    const mediaPath = msg.media ? await this.persistMedia(msg, slug) : null;

    const record: MessageRecord = {
      id: msg.id,
      timestamp: msg.timestamp.toISOString(),
      group: msg.groupName,
      groupJid: msg.groupJid,
      sender: msg.sender,
      senderName: msg.senderName,
      fromMe: msg.fromMe,
      type: msg.type,
      text: msg.text,
      quotedText: msg.quotedText,
      quotedSender: msg.quotedSender,
      ...(msg.mentionedJids?.length ? { mentionedJids: msg.mentionedJids } : {}),
      mediaPath,
      ...(msg.duracao_s ? { duracao_s: msg.duracao_s } : {}),
      ...(msg.paginas ? { paginas: msg.paginas } : {}),
      ...(msg.origem ? { origem: msg.origem } : {}),
      ...(msg.ator ? { ator: msg.ator } : {}),
      ...(msg.usuario ? { usuario: msg.usuario } : {}),
    };

    try {
      await this.store.saveRecord(slug, record);
    } catch (err) {
      logger.error({ err, group: msg.groupName, id: msg.id }, 'Falha ao gravar registro.');
    }
  }

  /** Writes a reaction (emoji) from a monitored group or a DM. */
  async handleReaction(reaction: InboundReaction): Promise<void> {
    if (!reaction.isDirect && !this.groups.isWatched(reaction.groupJid)) return;
    const slug = reaction.conversationSlug;
    const record: ReactionRecord = {
      targetId: reaction.targetId,
      emoji: reaction.emoji,
      reactor: reaction.reactor,
      reactorName: reaction.reactorName,
      fromMe: reaction.fromMe,
      timestamp: reaction.timestamp.toISOString(),
    };
    try {
      await this.store.saveReaction(slug, record);
    } catch (err) {
      logger.error({ err, group: reaction.groupName }, 'Failed to save reaction.');
    }
  }

  /** Persists a poll's definition (without the secret) so the panel can tally votes. */
  async handlePoll(poll: InboundPoll): Promise<void> {
    if (!poll.isDirect && !this.groups.isWatched(poll.groupJid)) return;
    const record: PollRecord = {
      pollMsgId: poll.pollMsgId,
      question: poll.question,
      options: poll.options,
      selectableCount: poll.selectableCount,
      timestamp: poll.timestamp.toISOString(),
    };
    try {
      await this.store.savePoll(poll.conversationSlug, record);
    } catch (err) {
      logger.error({ err, id: poll.pollMsgId }, 'Falha ao gravar enquete.');
    }
  }

  /** Persists a poll vote (append-only; idempotent tally in the reader). */
  async handlePollVote(vote: InboundPollVote): Promise<void> {
    if (!vote.isDirect && !this.groups.isWatched(vote.groupJid)) return;
    const record: PollVoteRecord = {
      pollMsgId: vote.pollMsgId,
      voter: vote.voter,
      voterName: vote.voterName,
      selectedHashes: vote.selectedHashes,
      timestamp: vote.timestamp.toISOString(),
    };
    try {
      await this.store.savePollVote(vote.conversationSlug, record);
    } catch (err) {
      logger.error({ err, id: vote.pollMsgId }, 'Falha ao gravar voto de enquete.');
    }
  }

  /** Writes a receipt (delivery/read) of an own message in a monitored group or DM. */
  async handleReceipt(receipt: InboundReceipt): Promise<void> {
    // DMs are always collected; groups only when marked (opt-in) — mirrors handle().
    if (!receipt.isDirect && !this.groups.isWatched(receipt.groupJid)) return;
    const slug = receipt.conversationSlug;
    const record: ReceiptRecord = {
      targetId: receipt.targetId,
      status: receipt.status,
      readBy: receipt.readBy,
      deliveredBy: receipt.deliveredBy,
      readByJids: receipt.readByJids,
      deliveredByJids: receipt.deliveredByJids,
      timestamp: receipt.timestamp.toISOString(),
    };
    try {
      await this.store.saveReceipt(slug, record);
    } catch (err) {
      logger.error({ err, group: receipt.groupName }, 'Falha ao gravar receipt.');
    }
  }

  /**
   * Writes a call (calls.jsonl, append-only). The status evolves (offer→...→
   * accept/reject/timeout); each transition is a line, and the reader applies
   * "last wins" by callId. Same opt-in (DM always; group only if monitored).
   */
  async handleCall(call: InboundCall): Promise<void> {
    if (!call.isDirect && !this.groups.isWatched(call.chatJid)) return;
    const record: CallRecord = {
      callId: call.callId,
      from: call.from,
      fromName: call.fromName,
      isVideo: call.isVideo,
      isGroup: call.isGroup,
      status: call.status,
      outcome: call.outcome,
      timestamp: call.timestamp.toISOString(),
    };
    try {
      await this.store.saveCall(call.conversationSlug, record);
    } catch (err) {
      logger.error({ err, id: call.callId }, 'Falha ao gravar chamada.');
    }
  }

  /**
   * Writes an edit of a received message (edits.jsonl, append-only). The
   * messages.jsonl is append-only — the edit lives here and is applied at read time.
   */
  async handleEdit(edit: InboundEdit): Promise<void> {
    if (!edit.isDirect && !this.groups.isWatched(edit.chatJid)) return;
    const record: EditRecord = {
      targetId: edit.targetId,
      newText: edit.newText,
      timestamp: edit.timestamp.toISOString(),
    };
    try {
      await this.store.saveEdit(edit.conversationSlug, record);
    } catch (err) {
      logger.error({ err, id: edit.targetId }, 'Failed to save edit.');
    }
  }

  /**
   * Writes the revocation of a message ("deleted for everyone") to deletes.jsonl
   * (append-only). The read hides the original content and marks it "deleted".
   */
  async handleDelete(del: InboundDelete): Promise<void> {
    if (!del.isDirect && !this.groups.isWatched(del.chatJid)) return;
    const record: DeleteRecord = {
      targetId: del.targetId,
      by: del.by,
      timestamp: del.timestamp.toISOString(),
    };
    try {
      await this.store.saveDelete(del.conversationSlug, record);
    } catch (err) {
      logger.error({ err, id: del.targetId }, 'Failed to save removal.');
    }
  }

  /**
   * Updates the CURRENT presence (typing/online/last seen) of a conversation
   * in the volatile sidecar. Presence is ephemeral: it overwrites, it does not accumulate history.
   * Same opt-in as the other reads (DM always; group only when monitored).
   */
  handlePresence(presence: InboundPresence): void {
    if (!presence.isDirect && !this.groups.isWatched(presence.chatJid)) return;
    this.presence.set({
      conversationSlug: presence.conversationSlug,
      chatJid: presence.chatJid,
      participant: presence.participant,
      state: presence.state,
      lastSeen: presence.lastSeen,
      timestamp: presence.timestamp.getTime(),
    });
  }

  /**
   * Downloads a monitored group's photo from the URL and saves it as avatar.jpg
   * (overwritten cache). `url` null/error = group without a photo → does nothing.
   */
  async saveAvatar(groupJid: string, groupName: string, url: string | null): Promise<void> {
    if (!url || !this.groups.isWatched(groupJid)) return;
    const slug = slugForGroup(groupJid, groupName);
    try {
      const res = await fetch(url);
      if (!res.ok || !res.body) return;
      const stream = Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]);
      await this.store.saveAvatar(slug, stream);
      logger.info({ group: groupName }, '🖼️  Foto do grupo atualizada.');
    } catch (err) {
      logger.warn({ err, group: groupName }, 'Falha ao baixar foto do grupo.');
    }
  }

  /**
   * CONTACT (DM) profile photo: saved directly by slug — DMs do not go
   * through groups.config, so there is no watch guard here.
   */
  async saveAvatarDm(slug: string, url: string | null): Promise<boolean> {
    if (!url) return false;
    try {
      // 30 s cap: a hanging download held up the reconciler cycle.
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok || !res.body) return false;
      const stream = Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]);
      await this.store.saveAvatar(slug, stream);
      return true;
    } catch (err) {
      logger.warn({ err, slug }, 'Falha ao baixar foto do contato.');
      return false;
    }
  }

  /** Downloads and saves the media. Errors are logged without bringing the process down. */
  private async persistMedia(msg: InboundMessage, slug: string): Promise<string | null> {
    const media = msg.media;
    if (!media) return null;

    const fileName = mediaFileName(
      msg.timestamp,
      msg.senderName,
      msg.type,
      msg.id,
      media.fileExtension,
    );

    try {
      if (await this.store.hasMedia(slug, media.kind, fileName)) {
        return `${slug}/${media.kind}/${fileName}`;
      }
      const stream = await media.download();
      const path = await this.store.saveMedia(slug, media.kind, fileName, stream);
      logger.info({ group: msg.groupName, file: fileName }, '⬇️  Media saved.');
      return path;
    } catch (err) {
      logger.error({ err, group: msg.groupName, id: msg.id }, 'Failed to download media.');
      return null;
    }
  }
}
