import { buildContacts, numberFromJid, roleOf, type Contacts } from "./contacts";
import { buildContext, buildPrompt, COPILOT_MAX_TOKENS, type GroupContext, type NeutralPrompt } from "./copilot";
import { dsSend, dsGroupMessages } from "./data-source";
import type { MessageView } from "./data";
import { baselineDoChat, carregarBaselinePadrao, contextoDeEscrita, type ContextoEscrita } from "./estilo/contexto";
import { travaAutonoma, type Trava } from "./estilo/identidade";
import { avaliarPostura, historicoDaConversa } from "./estilo/postura";
import { revisar } from "./estilo/revisar";
import { resolveProvider, streamCopilot } from "./llm";
import { DATA_DIR } from "./paths";
import { readTriage, type TriageState } from "./triage";

/**
 * AI auto-send: writes ONE reply to a client message and sends it, no human approval.
 *
 * The switch is the per-chat `autonomo` flag (the same one the MCP's `definir_modo` writes) AND
 * the copilot being on for the chat. The collector decides WHEN to call this (a DM, or a group
 * message that tags or quotes the account). Everything that can refuse a send refuses here:
 * the operator took over by hand, the client asked "are you a bot?", no basis in the chat's
 * memory, the style/posture review, or a reply that already went out. In those cases nothing is
 * sent and the result says why, so the collector can tell the operator.
 */

/** A message older than this is not answered by itself any more. */
export const AUTO_MAX_AGE_MS = 30 * 60_000;

export type AutoResult =
  | { status: "sent"; text: string; ticket?: string }
  /** Nothing to do: off, already answered, too old, or the operator is on the chat. No alert needed. */
  | { status: "skipped"; reason: string }
  /** The AI did NOT send and the operator should look: `reason` says why, `text` is the draft if there is one. */
  | { status: "held"; reason: string; text?: string };

export interface AutoDeps {
  triage(): Promise<TriageState>;
  messages(slug: string): Promise<MessageView[]>;
  contacts(): Promise<Contacts>;
  context(slug: string): Promise<GroupContext>;
  /** Whole model output for the prompt. Throws when no provider is configured. */
  complete(prompt: NeutralPrompt): Promise<string>;
  trava(msgs: MessageView[], contacts: Contacts, now: Date): Promise<Trava | null>;
  writing(slug: string, msgs: MessageView[], contacts: Contacts, now: Date): Promise<ContextoEscrita>;
  posture(msgs: MessageView[], contacts: Contacts, balloons: string[]): Promise<Array<{ regra: string; motivo: string }>>;
  send(jid: string, text: string, opts: Record<string, unknown>): Promise<{ ticket?: string }>;
  now(): Date;
}

const MEM_MARKER = /^\s*\[\[MEM:(ok|none)\]\]\s*\n?/i;

/** Splits the "[[MEM:ok]]" origin marker (1st line) from the message body. */
export function parseSuggestion(raw: string): { grounded: boolean; text: string } {
  const m = MEM_MARKER.exec(raw);
  return { grounded: m ? m[1]!.toLowerCase() === "ok" : false, text: raw.replace(MEM_MARKER, "").trim() };
}

export async function replyAutomatically(
  input: { slug: string; messageId: string },
  deps: AutoDeps = defaultAutoDeps,
): Promise<AutoResult> {
  const { slug, messageId } = input;
  const triage = await deps.triage();
  if (triage.autonomo[slug] !== true || triage.copilot[slug] !== true) {
    return { status: "skipped", reason: "auto_send_off" };
  }

  const now = deps.now();
  const [msgs, contacts] = await Promise.all([deps.messages(slug), deps.contacts()]);
  const idx = msgs.findIndex((m) => m.id === messageId);
  const target = msgs[idx];
  if (!target || target.fromMe === true) return { status: "skipped", reason: "target_not_found" };
  if (answeredAfter(msgs, idx, contacts)) return { status: "skipped", reason: "already_answered" };
  if (now.getTime() - new Date(target.timestamp).getTime() > AUTO_MAX_AGE_MS) {
    return { status: "skipped", reason: "too_old" };
  }

  // The operator answered by hand a moment ago, or the client asked if this is a bot.
  const trava = await deps.trava(msgs, contacts, now);
  if (trava?.regra === "operador_assumiu") return { status: "skipped", reason: "operator_took_over" };
  if (trava) return { status: "held", reason: `asked_if_bot: ${trava.motivo}` };

  const ctx = await deps.context(slug);
  const prompt = buildPrompt({ ...ctx, action: "sugerir", chat: [], targetTimestamp: target.timestamp });
  const { grounded, text } = parseSuggestion(await deps.complete(prompt));
  if (!text) return { status: "held", reason: "the model returned an empty reply" };
  // No support in the chat's memory: the operator decides, the AI does not guess.
  if (!grounded) return { status: "held", reason: "nothing in this client's memory to base the reply on", text };

  const escrita = await deps.writing(slug, msgs, contacts, now);
  const review = revisar({ ...escrita, baloes: [text], ignorarScore: false, agora: now });
  if (!review.ok) return { status: "held", reason: `style review refused it: ${review.resumo}`, text };
  const posture = await deps.posture(msgs, contacts, [text]);
  if (posture.length) {
    return { status: "held", reason: `posture review refused it: ${posture.map((h) => h.regra).join(", ")}`, text };
  }

  // Last look right before sending: someone may have answered while the model was writing.
  const fresh = await deps.messages(slug);
  const freshIdx = fresh.findIndex((m) => m.id === messageId);
  if (freshIdx === -1 || answeredAfter(fresh, freshIdx, contacts)) return { status: "skipped", reason: "already_answered" };

  const isDm = slug.startsWith("dm-");
  const r = await deps.send(target.groupJid, text, {
    humano: true,
    ator: "ia",
    slug,
    typos: triage.typos[slug] === true,
    ...(isDm ? {} : { citar: messageId }),
    ...(triage.latenciaMaxima[slug] !== undefined ? { latenciaMaxima_s: triage.latenciaMaxima[slug] } : {}),
  });
  return { status: "sent", text, ...(r.ticket ? { ticket: r.ticket } : {}) };
}

/** Any message from the account (or the team) after the target counts as answered. */
function answeredAfter(msgs: MessageView[], idx: number, contacts: Contacts): boolean {
  return msgs.slice(idx + 1).some((m) => !m.deleted && (m.fromMe === true || roleOf(contacts, numberFromJid(m.sender)) === "me"));
}

export const defaultAutoDeps: AutoDeps = {
  triage: () => readTriage(),
  messages: (slug) => dsGroupMessages(slug),
  contacts: () => buildContacts(),
  context: (slug) => buildContext(slug),
  async complete(prompt) {
    const provider = resolveProvider();
    if (!provider) throw new Error("No AI provider configured.");
    let out = "";
    for await (const chunk of streamCopilot(provider, { prompt, action: "sugerir", maxTokens: COPILOT_MAX_TOKENS })) out += chunk;
    return out;
  },
  trava: (msgs, contacts, now) => travaAutonoma(msgs, contacts, now),
  async writing(slug, msgs, contacts, now) {
    const padrao = await carregarBaselinePadrao(DATA_DIR);
    return contextoDeEscrita(msgs, contacts, now, baselineDoChat(slug, msgs, padrao));
  },
  async posture(msgs, contacts, balloons) {
    const p = await avaliarPostura({ historico: historicoDaConversa(msgs, contacts), baloes: balloons });
    return p.hits.map((h) => ({ regra: h.regra, motivo: h.motivo }));
  },
  async send(jid, text, opts) {
    const r = await dsSend(jid, text, opts);
    return { ticket: (r as { ticket?: string }).ticket };
  },
  now: () => new Date(),
};
