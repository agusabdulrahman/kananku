import { logger } from '../logger.js';
import { dueReports, jidOfPhone, type ReportGroup } from './relatorio-core.js';

export type GeneratedReport = { status: 'ok'; text: string } | { status: 'empty' };

export interface RelatorioDeps {
  connected(): boolean;
  /** Groups with report settings, read fresh from disk. */
  groups(): Promise<ReportGroup[]>;
  markSent(jid: string, day: string): Promise<void>;
  /** Asks the panel to write the report of `day` (counted in `timezone`). */
  generate(args: { slug: string; groupName: string; day: string; timezone: string }): Promise<GeneratedReport>;
  sendText(jid: string, text: string): Promise<void>;
  selfJid(): string | null;
  agora?: () => number;
  /** Pause between two recipients (anti-flood pacing). */
  esperar?: (ms: number) => Promise<void>;
}

const STEP_MS = 60_000;
/** Gap between two recipients, above the 5 s DM minimum of the anti-flood. */
const RECIPIENT_GAP_MS = 8_000;
const MAX_ATTEMPTS = 3;
const RETRY_AFTER_MS = 5 * 60_000;

interface Progress {
  attempts: number;
  nextTryAt: number;
  /** Recipients already served today, so a retry never repeats a message. */
  sentTo: Set<string>;
  gaveUp: boolean;
}

/**
 * Daily AI report of monitored groups: at the configured time, asks the panel for the report
 * and sends it to the recipient numbers. Once per group per day; failures retry a few times and
 * then tell the operator in the self-chat.
 */
export class Relatorio {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private readonly agora: () => number;
  private readonly esperar: (ms: number) => Promise<void>;
  /** Keyed by `${groupId}|${day}`. */
  private readonly progress = new Map<string, Progress>();

  constructor(private readonly deps: RelatorioDeps) {
    this.agora = deps.agora ?? Date.now;
    this.esperar = deps.esperar ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.passo(), STEP_MS);
    this.timer.unref?.();
    logger.info('📊 Daily group reports on.');
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One turn of the clock. */
  async passo(): Promise<void> {
    if (this.running || !this.deps.connected()) return;
    this.running = true;
    try {
      const now = this.agora();
      const due = dueReports(await this.deps.groups(), now);
      for (const { group, day } of due) await this.runOne(group, day, now);
      this.forget(day0(now));
    } catch (err) {
      logger.error({ err }, '📊 Report step failed.');
    } finally {
      this.running = false;
    }
  }

  private async runOne(group: ReportGroup, day: string, now: number): Promise<void> {
    const r = group.report;
    if (!r || !group.slug) return;
    const key = `${group.id}|${day}`;
    const p = this.progress.get(key) ?? { attempts: 0, nextTryAt: 0, sentTo: new Set<string>(), gaveUp: false };
    this.progress.set(key, p);
    if (p.gaveUp || now < p.nextTryAt) return;

    try {
      const report = await this.deps.generate({
        slug: group.slug,
        groupName: group.name,
        day,
        timezone: r.timezone,
      });
      if (report.status === 'empty' && r.skipIfEmpty) {
        await this.deps.markSent(group.id, day);
        logger.info({ group: group.name, day }, '📊 No messages today, report skipped.');
        return;
      }
      const text =
        report.status === 'ok' ? report.text : `Daily report · ${group.name} · ${day}\n\nNo messages today.`;
      let first = p.sentTo.size === 0;
      for (const phone of r.recipients) {
        if (p.sentTo.has(phone)) continue;
        if (!first) await this.esperar(RECIPIENT_GAP_MS);
        first = false;
        await this.deps.sendText(jidOfPhone(phone), text);
        p.sentTo.add(phone);
      }
      await this.deps.markSent(group.id, day);
      logger.info({ group: group.name, day, recipients: r.recipients.length }, '📊 Daily report sent.');
    } catch (err) {
      p.attempts += 1;
      p.nextTryAt = this.agora() + RETRY_AFTER_MS;
      const reason = err instanceof Error ? err.message : String(err);
      logger.warn({ group: group.name, attempt: p.attempts, reason }, '📊 Daily report failed.');
      if (p.attempts >= MAX_ATTEMPTS) {
        p.gaveUp = true;
        await this.notifyFailure(group.name, day, reason);
      }
    }
  }

  private async notifyFailure(name: string, day: string, reason: string): Promise<void> {
    const self = this.deps.selfJid();
    if (!self) return;
    await this.deps
      .sendText(self, `📊 Daily report for "${name}" (${day}) failed after ${MAX_ATTEMPTS} tries: ${reason.slice(0, 160)}`)
      .catch(() => {});
  }

  /** Drops progress of earlier days so the map does not grow forever. */
  private forget(keepFromDay: string): void {
    for (const key of this.progress.keys()) {
      const day = key.split('|')[1] ?? '';
      if (day < keepFromDay) this.progress.delete(key);
    }
  }
}

/** UTC calendar day two days back: older progress can no longer matter. */
function day0(nowMs: number): string {
  return new Date(nowMs - 2 * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Report text through the panel: `POST {panelUrl}/api/reports/generate` with Basic auth
 * (the same credentials the MCP uses; none when the panel is open).
 */
export function gerarPeloPainel(p: {
  panelUrl: string;
  /** Omit both when the panel has no login (local dev). */
  user?: string | undefined;
  pass?: string | undefined;
  fetch?: typeof globalThis.fetch;
}): RelatorioDeps['generate'] {
  const f = p.fetch ?? globalThis.fetch;
  const url = `${p.panelUrl.replace(/\/+$/, '')}/api/reports/generate`;
  const auth = p.user && p.pass ? `Basic ${Buffer.from(`${p.user}:${p.pass}`).toString('base64')}` : null;
  return async (args) => {
    const res = await f(url, {
      method: 'POST',
      headers: { ...(auth ? { authorization: auth } : {}), 'content-type': 'application/json' },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) throw new Error(`panel ${res.status}: ${(await res.text().catch(() => '')).slice(0, 120)}`);
    return (await res.json()) as GeneratedReport;
  };
}
