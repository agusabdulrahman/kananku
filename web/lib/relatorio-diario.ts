import type { NeutralPrompt } from './copilot';
import { dsGroupMessages } from './data-source';
import type { MessageView } from './data';
import { resolveProvider, streamCopilot } from './llm';
import { DEFAULT_REPORT, type ReportTimezone } from './report-config';

/** Max characters of conversation sent to the model (keeps cost and latency bounded). */
const MAX_TRANSCRIPT_CHARS = 24_000;
/** Max characters kept from a single message. */
const MAX_MESSAGE_CHARS = 600;

export interface ReportInput {
  /** One line per message, "[HH:MM] Name: text", in chronological order. */
  transcript: string;
  total: number;
  fromClients: number;
  /** Client messages after the account's last reply on that day (still waiting for an answer). */
  unanswered: string[];
  /** True when older lines were cut to fit MAX_TRANSCRIPT_CHARS. */
  truncated: boolean;
}

function hourFormat(tz: ReportTimezone): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false });
}

/** Calendar day (YYYY-MM-DD) of a UTC timestamp in the given time zone. */
export function dayInZone(timestamp: string, tz: ReportTimezone): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(timestamp),
  );
}

function textOf(m: MessageView): string {
  const body = (m.text || m.transcript || '').replace(/\s+/g, ' ').trim();
  const text = body || `[${m.type}]`;
  return text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS)}…` : text;
}

function authorOf(m: MessageView): string {
  return m.fromMe ? 'Me' : m.senderName || m.sender || '?';
}

/** Turns the messages of one day (in `tz`) into the compact input of the report. Pure. */
export function buildReportInput(
  messages: MessageView[],
  day: string,
  tz: ReportTimezone = DEFAULT_REPORT.timezone,
): ReportInput {
  const hours = hourFormat(tz);
  const todays = messages.filter((m) => dayInZone(m.timestamp, tz) === day).sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const lines = todays.map((m) => `[${hours.format(new Date(m.timestamp))}] ${authorOf(m)}: ${textOf(m)}`);

  // Drop the oldest lines first when over budget: the end of the day matters most.
  let truncated = false;
  let size = lines.reduce((n, l) => n + l.length + 1, 0);
  while (size > MAX_TRANSCRIPT_CHARS && lines.length > 1) {
    size -= (lines.shift() as string).length + 1;
    truncated = true;
  }

  let lastMine = -1;
  todays.forEach((m, i) => {
    if (m.fromMe) lastMine = i;
  });
  const unanswered = todays
    .slice(lastMine + 1)
    .filter((m) => !m.fromMe)
    .map((m) => `${authorOf(m)}: ${textOf(m)}`);

  return {
    transcript: lines.join('\n'),
    total: todays.length,
    fromClients: todays.filter((m) => !m.fromMe).length,
    unanswered,
    truncated,
  };
}

/** The prompt of the daily report. The report is always written in English. */
export function buildReportPrompt(
  groupName: string,
  day: string,
  input: ReportInput,
  tz: ReportTimezone = DEFAULT_REPORT.timezone,
): NeutralPrompt {
  const system = [
    {
      text:
        'You write the end-of-day report of a WhatsApp group for the account owner, who reads it on their phone. ' +
        'Be short and concrete. Plain text only, no markdown tables, no headings with #. Use short lines and "-" bullets. ' +
        'Never invent facts: only report what is in the conversation. Write in English. ' +
        'Use exactly these sections, skipping any that are empty: ' +
        '"Summary" (2-3 lines), "Decisions" (what was agreed), "Open questions" (asked but unanswered), ' +
        '"Waiting on you" (client messages with no reply from the owner), "Next steps" (who does what, with dates if stated).',
      cache: true,
    },
  ];
  const note = input.truncated ? '\n(Earlier messages of the day were cut for length.)' : '';
  const waiting = input.unanswered.length
    ? `\n\nClient messages after the owner's last reply (${input.unanswered.length}):\n${input.unanswered.map((u) => `- ${u}`).join('\n')}`
    : '';
  return {
    system,
    messages: [
      {
        role: 'user',
        content:
          `Group: ${groupName}\nDay: ${day} (${tz} time)\nMessages: ${input.total}${note}\n\n` +
          `Conversation:\n${input.transcript}${waiting}\n\nWrite the report.`,
      },
    ],
  };
}

export interface ReportDeps {
  readMessages(slug: string): Promise<MessageView[]>;
  /** Runs the prompt and returns the whole answer. */
  complete(prompt: NeutralPrompt): Promise<string>;
}

/** Default dependencies: the real message store and the configured LLM provider. */
export const defaultReportDeps: ReportDeps = {
  readMessages: dsGroupMessages,
  async complete(prompt) {
    const provider = resolveProvider();
    if (!provider) throw new Error('No AI provider configured (set COPILOT_OPENAI_API_KEY or ANTHROPIC_API_KEY).');
    // WAC_REPORT_MODEL lets the report use a different model from the copilot. Reasoning models
    // (e.g. the free Nemotron) can spend every token thinking and return no text: use a plain one.
    const model = process.env.WAC_REPORT_MODEL?.trim();
    const reportProvider = model ? { ...provider, modelFor: () => model } : provider;
    let out = '';
    for await (const chunk of streamCopilot(reportProvider, { prompt, action: 'resumir', maxTokens: 1500 })) out += chunk;
    return out.trim();
  },
};

export type ReportResult =
  | { status: 'ok'; text: string; total: number }
  | { status: 'empty'; total: 0 };

/**
 * Builds the report of one group for one day (YYYY-MM-DD, counted in `timezone`).
 * Returns `empty` (no model call, no cost) when the group had no messages that day.
 */
export async function generateGroupReport(
  args: { slug: string; groupName: string; day: string; timezone?: ReportTimezone },
  deps: ReportDeps = defaultReportDeps,
): Promise<ReportResult> {
  const tz = args.timezone ?? DEFAULT_REPORT.timezone;
  const input = buildReportInput(await deps.readMessages(args.slug), args.day, tz);
  if (input.total === 0) return { status: 'empty', total: 0 };
  const body = await deps.complete(buildReportPrompt(args.groupName, args.day, input, tz));
  if (!body) throw new Error('The model returned an empty report. It may be a reasoning model: set WAC_REPORT_MODEL (e.g. openai/gpt-4o-mini).');
  const header = `Daily report · ${args.groupName} · ${args.day}`;
  return { status: 'ok', text: `${header}\n\n${body}`, total: input.total };
}
