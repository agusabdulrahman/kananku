import { Fragment } from "react";

/* Chat formatting helpers — shared between Timeline and Bubble. */

export function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Day key (local YYYY-MM-DD) to group messages. */
export function mediaUrl(mediaPath: string): string {
  return `/api/media/${mediaPath.split("/").map(encodeURIComponent).join("/")}`;
}

export function baseName(p: string): string {
  return p.split("/").pop() ?? p;
}

/** Number (user-part) of a jid: 250...@lid -> 250..., 55..:12@s.. -> 55.. */
export function numberFromJid(jid: string): string {
  return (jid.split("@")[0] ?? "").split(":")[0] ?? "";
}

export type Contacts = { names: Map<string, string>; mine: Set<string>; team: Set<string> };

/** Resolves a jid to a display name (you / name / number). */
export function senderLabel(jid: string | null | undefined, contacts: Contacts): string | null {
  if (!jid) return null;
  const num = numberFromJid(jid);
  if (contacts.mine.has(num)) return "você";
  return contacts.names.get(num) ?? num;
}

/* Name color per sender (Telegram group style): the same sender always has
   the same color. Hue mixed with the text, to read well on both themes. */
const SENDER_COLORS = [
  "text-[color:color-mix(in_srgb,var(--color-hue-sky)_var(--ink-mix),var(--color-fg))]",
  "text-[color:color-mix(in_srgb,var(--color-hue-green)_var(--ink-mix),var(--color-fg))]",
  "text-[color:color-mix(in_srgb,var(--color-hue-violet)_var(--ink-mix),var(--color-fg))]",
  "text-[color:color-mix(in_srgb,var(--color-hue-amber)_var(--ink-mix),var(--color-fg))]",
  "text-[color:color-mix(in_srgb,var(--color-hue-pink)_var(--ink-mix),var(--color-fg))]",
  "text-[color:color-mix(in_srgb,var(--color-hue-teal)_var(--ink-mix),var(--color-fg))]",
];

export function senderColor(jid: string): string {
  const num = numberFromJid(jid);
  let h = 0;
  for (let i = 0; i < num.length; i++) h = (h * 31 + num.charCodeAt(i)) >>> 0;
  return SENDER_COLORS[h % SENDER_COLORS.length] ?? "text-info";
}

// WhatsApp-style formatting: *bold* _italic_ ~strikethrough~ `mono` (and ** __ ~~ ``` ).
export const FMT =
  /(\*\*[^\n]+?\*\*|__[^\n]+?__|~~[^\n]+?~~|```[\s\S]+?```|\*[^*\n]+?\*|_[^_\n]+?_|~[^~\n]+?~|`[^`\n]+?`)/g;

export const MONO_CLS = "mono rounded bg-bg/60 px-1 text-[0.92em]";

const URL_RE = /(https?:\/\/[^\s<>]+)/g;

/** Applies inline formatting to a span: URLs become links BEFORE (otherwise WhatsApp
    `_italic_` eats the `utm_medium` inside the URL). */
export function formatInline(text: string, keyPrefix: string): React.ReactNode[] {
  // split with a capture group: odd indices are the captured URLs
  return text.split(URL_RE).flatMap((part, i): React.ReactNode[] => {
    const key = `${keyPrefix}-u${i}`;
    if (i % 2 === 1) {
      return [
        <a
          key={key}
          href={part}
          target="_blank"
          rel="noreferrer"
          className="break-all text-info underline decoration-info/40 underline-offset-2 hover:decoration-info"
        >
          {part}
        </a>,
      ];
    }
    return formatWa(part, key);
  });
}

/** Pure WhatsApp formatting: *bold* _italic_ ~strikethrough~ `mono`. */
function formatWa(text: string, keyPrefix: string): React.ReactNode[] {
  return text.split(FMT).map((part, i) => {
    const key = `${keyPrefix}-${i}`;
    if (/^\*\*[\s\S]+\*\*$/.test(part)) return <strong key={key}>{part.slice(2, -2)}</strong>;
    if (/^__[\s\S]+__$/.test(part)) return <em key={key}>{part.slice(2, -2)}</em>;
    if (/^~~[\s\S]+~~$/.test(part)) return <s key={key}>{part.slice(2, -2)}</s>;
    if (/^```[\s\S]+```$/.test(part))
      return (
        <code key={key} className={MONO_CLS}>
          {part.slice(3, -3)}
        </code>
      );
    if (/^\*[\s\S]+\*$/.test(part)) return <strong key={key}>{part.slice(1, -1)}</strong>;
    if (/^_[\s\S]+_$/.test(part)) return <em key={key}>{part.slice(1, -1)}</em>;
    if (/^~[\s\S]+~$/.test(part)) return <s key={key}>{part.slice(1, -1)}</s>;
    if (/^`[\s\S]+`$/.test(part))
      return (
        <code key={key} className={MONO_CLS}>
          {part.slice(1, -1)}
        </code>
      );
    return part;
  });
}

/** Swaps @<id> mentions for @você/@nome and applies WhatsApp formatting to the rest. */
export function renderMentions(text: string, contacts: Contacts): React.ReactNode[] {
  return text.split(/(@\d{6,})/g).map((part, i) => {
    const match = /^@(\d{6,})$/.exec(part);
    if (!match) {
      return <Fragment key={`t${i}`}>{formatInline(part, `t${i}`)}</Fragment>;
    }
    const num = match[1] ?? "";
    if (contacts.mine.has(num)) {
      return (
        // biome-ignore lint/suspicious/noArrayIndexKey: static tokens of a text
        <span
          key={i}
          className="rounded border border-accent/25 bg-accent/15 px-1 font-medium text-accent"
        >
          @você
        </span>
      );
    }
    const name = contacts.names.get(num);
    return (
      // biome-ignore lint/suspicious/noArrayIndexKey: static tokens of a text
      <span key={i} className="font-medium text-info">
        @{name ?? num}
      </span>
    );
  });
}

/** Segmented control with a sliding indicator (effect #9). Segments of equal width. */
