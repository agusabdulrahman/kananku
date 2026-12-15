import { type Contacts, buildContacts, displayNameOf, numberFromJid, roleOf } from "./contacts";
import { type GroupSummary, type MessageView, listGroups, readGroupRecords } from "./data";
import { fundirMensagens } from "./dm-irmaos";
import { readTriage } from "./triage";
import { type SlaBand, aguardandoValido, buildSlaInfo } from "./sla";

/** Why a group shows up in the inbox. Order = visual priority. */
export type InboxReason = "client-waiting" | "mentioned";

export interface InboxItem {
  slug: string;
  groupName: string;
  reason: InboxReason;
  /** Short preview of what triggered the item (text or media label). */
  preview: string;
  /** Who wrote the trigger message (display name). */
  who: string;
  /** ISO timestamp of the trigger message (basis of "resolved"). */
  timestamp: string;
  // ── SLA / urgency ──────────────────────────────────────────────────────────
  /** ISO timestamp of the 1st unanswered client message (basis of urgency). */
  waitingSince: string;
  /** Milliseconds of wait computed server-side (now − waitingSince). */
  waitingMs: number;
  /** Urgency band: fresh < mild < warm < hot. */
  band: SlaBand;
  /** Relative label in pt-BR: "há 3h", "há 2 dias". */
  waitingLabel: string;
}

const TYPE_LABEL: Record<string, string> = {
  audio: "áudio",
  image: "imagem",
  video: "vídeo",
  gif: "GIF",
  document: "documento",
  sticker: "figurinha",
};

/** Short preview of a message: text/transcription or media label. */
function previewOf(m: MensagemAvaliavel): string {
  const body = m.text?.trim() || m.transcript?.trim() || "";
  if (body) return body.length > 120 ? `${body.slice(0, 117)}…` : body;
  return m.type !== "text" ? `[${TYPE_LABEL[m.type] ?? m.type}]` : "";
}

/** true if the text mentions any of the ids that are "you" (@<ownId>). */
function mentionsMe(text: string, ownIds: Set<string>): boolean {
  for (const match of text.matchAll(/@(\d{6,})/g)) {
    const num = match[1];
    if (num && ownIds.has(num)) return true;
  }
  return false;
}

/**
 * Internal type of the evaluation result (before computing the SLA).
 * waitingSince = ISO timestamp of the 1st client message without a reply.
 */
export interface GroupVerdict {
  reason: InboxReason;
  preview: string;
  who: string;
  /** ISO of the trigger message (the most recent without a reply). */
  timestamp: string;
  /** ISO of the 1st client message still unanswered (start of the wait). */
  waitingSince: string;
}

/**
 * Decides whether a group "asks for attention" and why, by looking at its messages.
 *
 * Heuristic (deliberately simple and honest — no NLP):
 *
 * - **client waiting**: the last message in the group is from a client
 *   (roleOf === "client") and none of your messages (fromMe) came afterwards.
 *   waitingSince = timestamp of the FIRST client message in that
 *   uninterrupted sequence without a reply (= the real start of the wait, not just the last msg).
 *
 * - **you were mentioned**: there is an @you with no reply from you afterwards — someone
 *   cited you and you have not written anything since the mention.
 *   waitingSince = timestamp of the most recent unanswered mention.
 *
 * Known limitations: it does not understand the substance (a client "obrigado!" counts
 * as "waiting"); "replied" = any later fromMe, not just a direct
 * reply; media without transcription enters as "[áudio]" etc. Start honest: it is a
 * radar of "something is stuck", not an intent classifier.
 */
export type MensagemAvaliavel = Pick<
  MessageView,
  'sender' | 'senderName' | 'timestamp' | 'text' | 'type' | 'fromMe'
> & { transcript?: string | null };

export function evaluateGroup(
  messages: MensagemAvaliavel[],
  contacts: Contacts,
): GroupVerdict | null {
  if (messages.length === 0) return null;

  // Index of your last message — everything after it is "without a reply".
  let lastMine = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.fromMe) {
      lastMine = i;
      break;
    }
  }

  const last = messages[messages.length - 1];
  if (!last) return null;
  const lastIsMine = lastMine === messages.length - 1;

  // 1) Client waiting: the last message is from a client and I did not reply afterwards.
  if (!lastIsMine && roleOf(contacts, numberFromJid(last.sender)) === "client") {
    // Finds the FIRST client message in that sequence without a reply.
    // Walks backwards from lastMine+1 until it finds a
    // message that is not from a client (or reaches the start).
    let waitingSince = last.timestamp; // fallback = last msg
    for (let i = lastMine + 1; i < messages.length; i++) {
      const m = messages[i];
      if (!m || m.fromMe) break; // should be impossible here, but guarantees it
      // Only counts client messages as the "start of the wait"
      if (roleOf(contacts, numberFromJid(m.sender)) === "client") {
        waitingSince = m.timestamp;
        break; // the oldest in that sequence
      }
    }
    return {
      reason: "client-waiting",
      preview: previewOf(last),
      who: displayNameOf(contacts, last.senderName, numberFromJid(last.sender)),
      timestamp: last.timestamp,
      waitingSince,
    };
  }

  // 2) You were mentioned and did not reply: looks for the most recent mention
  //    that is after your last message.
  for (let i = messages.length - 1; i > lastMine; i--) {
    const m = messages[i];
    if (!m || m.fromMe) continue;
    if (m.text && mentionsMe(m.text, contacts.ownIds)) {
      return {
        reason: "mentioned",
        preview: previewOf(m),
        who: displayNameOf(contacts, m.senderName, numberFromJid(m.sender)),
        timestamp: m.timestamp,
        // For mentions, the wait starts at the mention message itself.
        waitingSince: m.timestamp,
      };
    }
  }

  return null;
}

/**
 * Scans all the monitored groups (skipping muted ones) and returns the list
 * sorted by **real urgency**: whoever has been waiting longest appears
 * first (waitingMs descending). Items whose timestamp was already marked
 * "resolved" in the group (resolved[slug] >= timestamp) are discarded.
 *
 * Ordering rule:
 *   1. All the items (client-waiting and mentioned) are sorted by
 *      waitingMs descending — whoever has waited longest appears on top.
 *   2. Mentions have no artificial priority over client-waiting: what matters
 *      is the wait time, whatever the reason. The exception would be an exact
 *      tie in ms (rare), where 'mentioned' goes up for being more urgent to the
 *      operator (cited them by name). In practice, time dominates.
 *
 * This inverts the previous ordering (most-recent first), which put the
 * most recent client on top and sank the oldest — inverted urgency.
 */
export interface OpcoesInbox {
  /** Only these chats go in (the others are not even read). */
  slugs?: ReadonlySet<string>;
  /** Does not apply the owner "muted" (the support agent queue does not vanish because of it). */
  ignorarSilenciados?: boolean;
  /**
   * Canonical slug of each chat: those that land on the same one (a DM split into phone ×
   * LID) are evaluated as a single conversation and become one item.
   */
  canonicoDe?: (slug: string) => string;
  /** Conversation list already read in this request: avoids scanning the chats again. */
  grupos?: GroupSummary[];
}

/** Joins the candidates by conversation (`canonicoDe`), in the order they appear. */
export function agruparConversas<T extends { slug: string }>(
  candidatos: T[],
  canonicoDe: (slug: string) => string = (s) => s,
): Array<{ slug: string; membros: T[] }> {
  const porSlug = new Map<string, T[]>();
  for (const c of candidatos) {
    const k = canonicoDe(c.slug);
    porSlug.set(k, [...(porSlug.get(k) ?? []), c]);
  }
  return [...porSlug].map(([slug, membros]) => ({ slug, membros }));
}

/** Evaluates the conversation with the records of all its slugs merged by id. */
export function avaliarConversa<T extends MensagemAvaliavel & { id: string }>(
  listas: T[][],
  contacts: Contacts,
): GroupVerdict | null {
  return evaluateGroup(listas.length === 1 ? (listas[0] ?? []) : fundirMensagens(listas), contacts);
}

/** Chats the queue evaluates: the requested slice, minus the muted ones (unless ignored). */
export function candidatosDoInbox<T extends { slug: string }>(
  groups: T[],
  muted: Record<string, boolean | undefined>,
  opts: OpcoesInbox = {},
): T[] {
  return groups.filter(
    (g) => (!opts.slugs || opts.slugs.has(g.slug)) && (opts.ignorarSilenciados || !muted[g.slug]),
  );
}

export async function buildInbox(opts: OpcoesInbox = {}): Promise<InboxItem[]> {
  const now = Date.now(); // computed once, server-side
  const [groups, contacts, triage] = await Promise.all([
    opts.grupos ?? listGroups(),
    buildContacts(),
    readTriage(),
  ]);

  const candidates = candidatosDoInbox(groups, triage.muted, opts);

  const items = await Promise.all(
    agruparConversas(candidates, opts.canonicoDe).map(async ({ slug, membros }) => {
      const verdict = avaliarConversa(await Promise.all(membros.map((m) => readGroupRecords(m.slug))), contacts);
      if (!verdict) return null;
      const g = membros.find((m) => m.slug === slug) ?? membros[0];
      if (!g) return null;

      // Resolved up to here? (lastResolved >= trigger timestamp) → it disappears.
      const resolvedAt = membros.map((m) => triage.resolved[m.slug] ?? "").reduce((a, b) => (b > a ? b : a), "");
      if (resolvedAt && resolvedAt >= verdict.timestamp) return null;

      const sla = buildSlaInfo(verdict.waitingSince, now);
      // A wait too old = dead history, not a queue (SLA_MAX_IDADE_MS).
      if (!aguardandoValido(sla.waitingMs)) return null;

      return {
        slug,
        groupName: g.name,
        reason: verdict.reason,
        preview: verdict.preview,
        who: verdict.who,
        timestamp: verdict.timestamp,
        waitingSince: sla.waitingSince,
        waitingMs: sla.waitingMs,
        band: sla.band,
        waitingLabel: sla.label,
      } satisfies InboxItem;
    }),
  );

  return items
    .filter((it): it is InboxItem => it !== null)
    // Sorts by urgency: longest wait first.
    // A tie in ms (rare): 'mentioned' goes up (more urgent by name).
    .sort((a, b) => {
      const diff = b.waitingMs - a.waitingMs;
      if (diff !== 0) return diff;
      if (a.reason === "mentioned" && b.reason !== "mentioned") return -1;
      if (b.reason === "mentioned" && a.reason !== "mentioned") return 1;
      return 0;
    });
}
