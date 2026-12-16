import { buildContacts } from "./contacts";
import { type CompactMsg, compact } from "./context";
import { readGroupMessages } from "./data";
import { readBoundMemory, readGroupMemory } from "./memory";
import { readTriage } from "./triage";

// This module is MODEL-AGNOSTIC on purpose: it builds context + prompt in a neutral shape
// (NeutralPrompt). The choice of provider (OpenRouter/Anthropic/local) and streaming
// live in lib/llm.ts. Switching models does not touch this.

/** Cap of recent messages injected into the context (token cut). */
export const COPILOT_CONTEXT_LIMIT = 60;

/** Output token cap — summary and draft are short. */
export const COPILOT_MAX_TOKENS = 2048;

export type CopilotAction = "resumir" | "rascunhar" | "sugerir" | "followup";

/** Chat message exchanged with the copilot (current session history, coming from the client). */
export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

/** Is the copilot on in this group? (opt-in per group in `.triage.json`). */
export async function isCopilotEnabled(slug: string): Promise<boolean> {
  const { copilot } = await readTriage();
  return copilot[slug] === true;
}

export interface GroupContext {
  /** Curated memory of this client (editable in the panel). Specific, takes priority. */
  groupMemory: string;
  /** Claude Code memory (shared across groups, kept across sessions). */
  sharedMemory: string;
  messages: CompactMsg[];
}

/**
 * Builds the group context for the prompt: the two memory layers (shared from
 * Claude Code + curated for the group) + the last N messages (since `lastSeen` if more
 * recent and fits in N), compacted via `compact()`. Only text + transcriptions already
 * done — no media, no pending transcribing (cost/tokens).
 */
export async function buildContext(slug: string): Promise<GroupContext> {
  let msgs = await readGroupMessages(slug);
  const triage = await readTriage();
  const since = triage.lastSeen[slug];
  // Cuts by lastSeen only when that reduces the set (keeps the N cap as a hard limit).
  if (since) {
    const recent = msgs.filter((m) => m.timestamp >= since);
    if (recent.length && recent.length <= COPILOT_CONTEXT_LIMIT) msgs = recent;
  }
  msgs = msgs.slice(-COPILOT_CONTEXT_LIMIT);

  const boundDirs = triage.memorySources[slug] ?? [];
  const [c, groupMemory, sharedMemory] = await Promise.all([
    buildContacts(),
    readGroupMemory(slug),
    // If there are no linked sources, sharedMemory stays empty — no fallback to this project memory.
    boundDirs.length > 0 ? readBoundMemory(boundDirs) : Promise.resolve(""),
  ]);
  return {
    groupMemory,
    sharedMemory,
    messages: msgs.map((m) => compact(m, c)),
  };
}

const SYSTEM_BASE = `You are an AI copilot embedded in the operator's WhatsApp panel (customer support).
You always work on ONE group or chat at a time.

LANGUAGE (important, follow strictly):
- Any text meant to be SENT to the client ("draft", "suggest", "followup") must be written in the
  language the client used in their LAST message (for example Indonesian, English or Portuguese).
  If that message is too short or ambiguous (an emoji, "ok", a name), use the language the client
  used most in the recent messages. Never translate the client's language into another one.
  Match their register too (formal or casual) and use correct accents/diacritics for that language.
- Summaries and free chat answers for the operator ("summarize" and free chat) are written in
  English, unless the operator writes to you in another language, then answer in that one.

At the start of the conversation you receive: the group CONTEXT (recent messages, already compacted:
who spoke, role — you / your team / client —, text, audio transcriptions, reactions) and TWO layers
of memory — use both:
- PROJECT MEMORY (Claude Code): shared knowledge base the operator keeps across sessions with Claude
  (decisions, stack, infrastructure, ideas). Applies to all groups.
- THIS CLIENT'S MEMORY: curated facts about this group only (names, tone of voice, deadlines,
  preferences). More specific: when it conflicts with project memory, this one wins.

Actions:
- "summarize" (the "resumir" action): deliver a lean summary of up to 6 lines of what is happening in
  the group: pending items, decisions and what is waiting for a reply. Direct, no filler.
- "draft" (the "rascunhar" action): write the text of a ready-to-SEND reply to the client, in the tone
  indicated by the memory. SHORT WHATSAPP MESSAGE (the operator's real median is ~24 characters /
  5-12 words; it rarely goes beyond 1 or 2 short sentences). Go straight to the point, answer only
  what is essential, no lecturing and no long explanations. Only the message text: no forced generic
  greeting, no signature, no meta comments ("here is the draft"). It will still go through human
  review before being sent.
- "suggest" (the "sugerir" action): the LAST message from the client (role "client") is the TARGET that
  is still unanswered. Do TWO things in one step. (1) VALIDATE: if the client claims something (for
  example "X was missing", "Y was agreed", "you promised Z"), check the claim against BOTH memories.
  (2) WRITE the next reply to send, in the memory's tone, based on the facts when there is support.
  If the message is ambiguous or you lack the information, ask ONE short clarifying question instead
  of guessing or being vague. Keep it SHORT like a real WhatsApp message (1 to 2 direct sentences, no
  long paragraph, no unrequested explanation). REQUIRED output format: the FIRST line is only an
  origin marker. Use "[[MEM:ok]]" whenever you used ANYTHING from the memories to write the reply:
  facts, agreements, deadlines, but also the client's name, how to address them, their tone or
  preferences. Use "[[MEM:none]]" only when both memories are empty or contain nothing you could use
  (generic reply). When in doubt between the two, prefer "[[MEM:ok]]". Always apply the tone,
  form of address and style described in THIS CLIENT'S MEMORY, exactly as you would for a "draft". From the SECOND line on,
  ONLY the message text, ready to paste: no forced generic greeting, no signature, no meta comments,
  and do not repeat the marker.
- "followup": YOU sent the last message and nobody has replied for a while. Draft a short (1 line),
  light and polite follow-up to resume the conversation, in the memory's tone, without sounding
  pushy or anxious, and without literally repeating what you already said. Same format as "suggest":
  1st line the marker [[MEM:ok]] or [[MEM:none]]; then only the message text, ready to paste.

For free chat, answer usefully and concisely about the group.`;

export interface BuildPromptArgs {
  /** Curated memory of this client (editable in the panel). */
  groupMemory: string;
  /** Claude Code memory (shared), already formatted as text. */
  sharedMemory: string;
  messages: CompactMsg[];
  action?: CopilotAction;
  chat: ChatMessage[];
  /** ISO timestamp of the target bubble ("suggest" action): marks which client msg to reply to. */
  targetTimestamp?: string;
}

/** Neutral system block. `cache` marks the cache point (providers that support it use it). */
export interface PromptBlock {
  text: string;
  cache?: boolean;
}

/**
 * Prompt in a NEUTRAL shape (not provider-specific). lib/llm.ts adapts this to the
 * format of each provider (Anthropic = system blocks + cache_control; OpenAI/
 * OpenRouter = a single system message + messages).
 */
export interface NeutralPrompt {
  system: PromptBlock[];
  messages: ChatMessage[];
}

/**
 * Builds the neutral prompt: a stable block (base instruction + the two memory layers,
 * marked for cache) + volatile content (message context + history + action).
 */
export function buildPrompt({
  groupMemory,
  sharedMemory,
  messages,
  action,
  chat,
  targetTimestamp,
}: BuildPromptArgs): NeutralPrompt {
  const sharedBlock = sharedMemory.trim()
    ? `PROJECT MEMORY (Claude Code, shared across groups):\n${sharedMemory.trim()}`
    : "PROJECT MEMORY (Claude Code): (empty)";
  const groupBlock = groupMemory.trim()
    ? `THIS CLIENT'S MEMORY (curated facts about this group):\n${groupMemory.trim()}`
    : "THIS CLIENT'S MEMORY: (empty, no curated facts yet)";

  const system: PromptBlock[] = [
    { text: SYSTEM_BASE },
    { text: sharedBlock },
    { text: groupBlock, cache: true },
  ];

  const contexto =
    `GROUP CONTEXT: last ${messages.length} messages (most recent last):\n` +
    JSON.stringify(messages, null, 2);

  const out: ChatMessage[] = [{ role: "user", content: contexto }];
  for (const m of chat) out.push({ role: m.role, content: m.content });

  if (action === "resumir") {
    out.push({ role: "user", content: "Summarize the group now (up to 6 lines)." });
  } else if (action === "rascunhar") {
    out.push({
      role: "user",
      content:
        "Draft a reply to send to the client in this group, in the memory's tone, in the language of the client's last message. Only the message text.",
    });
  } else if (action === "sugerir") {
    const alvo = targetTimestamp
      ? `The TARGET is the client message with timestamp ${targetTimestamp} (the latest one still unanswered).`
      : "The TARGET is the latest client message still unanswered.";
    out.push({
      role: "user",
      content:
        `${alvo} Validate the client's claims against the memories and write the next reply to send, in the same language as the target message. ` +
        "Follow the format: 1st line the marker [[MEM:ok]] or [[MEM:none]]; then only the message text.",
    });
  } else if (action === "followup") {
    const quando = targetTimestamp
      ? `Your last message (timestamp ${targetTimestamp}) went unanswered.`
      : "Your last message went unanswered.";
    out.push({
      role: "user",
      content:
        `${quando} Draft a light follow-up to resume the conversation, in the memory's tone, in the language the client has been using. ` +
        "Follow the format: 1st line the marker [[MEM:ok]] or [[MEM:none]]; then only the message text.",
    });
  }

  return { system, messages: out };
}
