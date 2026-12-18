import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { logger } from '../logger.js';
import {
  addressedToMe,
  expired,
  MAX_ATTEMPTS,
  type Pending,
  ready,
  RETRY_AFTER_MS,
} from './auto-resposta-core.js';
import { type PainelHttp, postarNoPainel } from './painel-http.js';

/** What the panel answers for one message (see `replyAutomatically` in the panel). */
export type AutoOutcome =
  | { status: 'sent'; text: string; ticket?: string }
  | { status: 'skipped'; reason: string }
  | { status: 'held'; reason: string; text?: string };

export interface AutoRespostaDeps {
  connected(): boolean;
  /** Is auto-send on for this chat (flag `autonomo` AND copilot on in `.triage.json`)? */
  enabled(slug: string): Promise<boolean>;
  /** The account's phone JID and LID, to tell when it is tagged. */
  selfJids(): string[];
  /** Asks the panel to write and send the reply. */
  call(args: { slug: string; messageId: string }): Promise<AutoOutcome>;
  /** Message to the operator's self-chat. */
  notify(text: string): Promise<void>;
  agora?: () => number;
}

export interface AutoMsg {
  id: string;
  conversationSlug: string;
  groupName: string;
  isDirect: boolean;
  fromMe: boolean;
  text: string;
  mentionedJids?: string[] | undefined;
  quotedSender: string | null;
}

const STEP_MS = 5_000;
/** Skips that need no note to the operator: someone already answered, or the switch is off. */
const QUIET_SKIPS = new Set(['already_answered', 'auto_send_off']);

/**
 * AI auto-send trigger. Watches the incoming flow: a message meant for the AI (a DM, or a group
 * message that tags or quotes the account) in a chat with auto-send on starts a short wait; when
 * the chat is quiet, the panel is asked to write and send the reply. Anything the account sends
 * meanwhile (the operator, or anyone) cancels the wait: the conversation is not the AI's any more.
 * All the guards (operator took over, "are you a bot?", memory, style) live in the panel.
 */
export class AutoResposta {
  private readonly pending = new Map<string, Pending>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private readonly agora: () => number;

  constructor(private readonly deps: AutoRespostaDeps) {
    this.agora = deps.agora ?? Date.now;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.passo(), STEP_MS);
    this.timer.unref?.();
    logger.info('🤖 AI auto-send trigger on.');
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Each message of the flow (received or own). */
  async onMensagem(msg: AutoMsg): Promise<void> {
    const slug = msg.conversationSlug;
    if (msg.fromMe) {
      this.pending.delete(slug);
      return;
    }
    // Queue even when auto-send is off right now: the switch is checked when the wait ends
    // (`run`), so a chat turned on meanwhile still gets answered instead of the message being lost.
    const now = this.agora();
    const addressed = msg.text.trim() ? addressedToMe(msg, this.deps.selfJids()) : null;
    if (addressed) logger.info({ chat: msg.groupName, addressed }, '🤖 Message for the AI queued.');
    const current = this.pending.get(slug);
    if (addressed) {
      this.pending.set(slug, {
        slug,
        chatName: msg.groupName,
        messageId: msg.id,
        addressed,
        firstAt: current?.firstAt ?? now,
        lastAt: now,
        attempts: 0,
      });
    } else if (current) {
      // The people kept talking: the wait restarts, the target stays the addressed message.
      current.lastAt = now;
    }
  }

  /** One turn of the clock: answers the chats whose burst has closed. */
  async passo(): Promise<void> {
    if (this.running || !this.deps.connected()) return;
    this.running = true;
    try {
      const now = this.agora();
      for (const p of [...this.pending.values()]) {
        if (expired(p, now)) {
          this.pending.delete(p.slug);
          continue;
        }
        if (!ready(p, now)) continue;
        this.pending.delete(p.slug);
        await this.run(p);
      }
    } catch (err) {
      logger.error({ err }, '🤖 Auto-send step failed.');
    } finally {
      this.running = false;
    }
  }

  private async run(p: Pending): Promise<void> {
    // Re-check at the last moment: the operator may have turned it off while we waited.
    if (!(await this.deps.enabled(p.slug))) {
      logger.info({ chat: p.chatName, slug: p.slug }, '🤖 Auto-send is off for this chat (needs Auto-send AND copilot on): left for the operator.');
      return;
    }
    try {
      const r = await this.deps.call({ slug: p.slug, messageId: p.messageId });
      if (r.status === 'sent') {
        logger.info({ chat: p.chatName, addressed: p.addressed }, '🤖 AI replied.');
      } else if (r.status === 'skipped') {
        logger.info({ chat: p.chatName, reason: r.reason }, '🤖 AI did not reply.');
        // A silent skip looked like "auto-send does nothing": say why, except the harmless ones.
        if (!QUIET_SKIPS.has(r.reason)) await this.tellOperator(`🤖 Did not reply in "${p.chatName}": ${r.reason}.`);
      } else {
        logger.warn({ chat: p.chatName, reason: r.reason }, '🤖 AI held a reply.');
        await this.tellOperator(
          `🤖 Held, not sent — "${p.chatName}": ${r.reason}.` + (r.text ? `\nDraft: ${r.text.slice(0, 300)}` : ''),
        );
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      const attempts = p.attempts + 1;
      logger.warn({ chat: p.chatName, attempt: attempts, reason }, '🤖 Auto-send failed.');
      if (attempts < MAX_ATTEMPTS) {
        // Retry later; a newer message for this chat takes the slot over.
        if (!this.pending.has(p.slug)) this.pending.set(p.slug, { ...p, attempts, lastAt: this.agora() + RETRY_AFTER_MS });
      } else {
        await this.tellOperator(`🤖 Could not reply in "${p.chatName}" after ${MAX_ATTEMPTS} tries: ${reason.slice(0, 160)}`);
      }
    }
  }

  private async tellOperator(text: string): Promise<void> {
    await this.deps.notify(text).catch(() => {});
  }
}

/**
 * Reader of the per-chat switch in `.triage.json`: Auto-send is on when the `autonomo` flag AND the
 * copilot are both on. Cached for a few seconds so a busy chat does not re-read the file per message.
 */
export function autoEnvioLigado(dataDir: string, agora: () => number = Date.now): (slug: string) => Promise<boolean> {
  let cache: { at: number; on: Set<string> } | null = null;
  return async (slug) => {
    if (!cache || agora() - cache.at > 5_000) {
      const on = new Set<string>();
      try {
        const t = JSON.parse(await readFile(join(dataDir, '.triage.json'), 'utf8')) as {
          autonomo?: Record<string, unknown>;
          copilot?: Record<string, unknown>;
        };
        for (const [k, v] of Object.entries(t.autonomo ?? {})) if (v === true && t.copilot?.[k] === true) on.add(k);
      } catch {
        // no triage yet: nothing is on
      }
      cache = { at: agora(), on };
    }
    return cache.on.has(slug);
  };
}

/** Panel caller: `POST {panelUrl}/api/copilot/auto-reply` (writing a reply can take a while). */
export function pedirRespostaAoPainel(p: PainelHttp): AutoRespostaDeps['call'] {
  return postarNoPainel<AutoOutcome>(p, '/api/copilot/auto-reply', 120_000);
}
