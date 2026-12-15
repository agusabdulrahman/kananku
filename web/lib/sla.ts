/**
 * SLA / urgency utilities for the inbox.
 *
 * Waiting-time bands (increasing urgency):
 *   fresh   — < 1 h   → text-fg-faint            (no pressure)
 *   mild    — 1–4 h   → text-warn                (light attention — amber)
 *   warm    — 4–24 h  → text-danger              (medium urgency — red)
 *   hot     — ≥ 24 h  → font-semibold text-danger (high urgency — red bold)
 *
 * Design: rare ember, mono, hairline — no loud traffic light.
 * Mentions take display priority but urgency is based on the same waitingMs.
 */

export type SlaBand = "fresh" | "mild" | "warm" | "hot";

export interface SlaInfo {
  /** ISO timestamp of the first unanswered customer message. */
  waitingSince: string;
  /** Waiting milliseconds (now - waitingSince). */
  waitingMs: number;
  /** Urgency band. */
  band: SlaBand;
  /** Human-readable label in English: "3h ago", "2 days ago". */
  label: string;
}

const MS_1H = 60 * 60 * 1000;
const MS_4H = 4 * MS_1H;
const MS_24H = 24 * MS_1H;

export function getBand(waitingMs: number): SlaBand {
  if (waitingMs < MS_1H) return "fresh";
  if (waitingMs < MS_4H) return "mild";
  if (waitingMs < MS_24H) return "warm";
  return "hot";
}

/**
 * Relative label in English for a waiting time.
 * Computed server-side from a passed-in `now` to avoid hydration mismatch
 * (no Date.now() in the client render).
 */
export function relativeLabel(waitingMs: number): string {
  const mins = Math.floor(waitingMs / 60_000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(waitingMs / MS_1H);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(waitingMs / MS_24H);
  if (days === 1) return "1 day ago";
  return `${days} days ago`;
}

/** Urgency color by band, same rules as the waiting ring (amber up to 4 h, red after). */
export const BAND_LABEL_CLASS: Record<SlaBand, string> = {
  fresh: "text-fg-faint",
  mild:  "text-warn",
  warm:  "text-danger",
  hot:   "font-semibold text-danger",
};

/** Left border color of urgency (hairline). */
export const BAND_BORDER_CLASS: Record<SlaBand, string> = {
  fresh: "border-l-line",
  mild:  "border-l-warn-mark",
  warm:  "border-l-[color:color-mix(in_oklab,var(--color-danger)_40%,transparent)]",
  hot:   "border-l-[color:color-mix(in_oklab,var(--color-danger)_55%,transparent)]",
};

/**
 * Build SlaInfo from a waitingSince ISO timestamp and the current `now`
 * (passed as a parameter for server-side consistency).
 */
export function buildSlaInfo(waitingSince: string, now: number): SlaInfo {
  const waitingMs = Math.max(0, now - new Date(waitingSince).getTime());
  const band = getBand(waitingMs);
  const label = relativeLabel(waitingMs);
  return { waitingSince, waitingMs, band, label };
}

/**
 * Count items per band.
 */
export function countByBand(items: Array<{ band: SlaBand }>): Record<SlaBand, number> {
  const counts: Record<SlaBand, number> = { fresh: 0, mild: 0, warm: 0, hot: 0 };
  for (const item of items) {
    counts[item.band]++;
  }
  return counts;
}

/**
 * A conversation idle longer than this is not counted as "waiting for a reply":
 * it is dead history (e.g. old DM history sync), not a work queue.
 */
export const SLA_MAX_IDADE_MS = 30 * MS_24H;

/** True if a waiting time still means a real customer is waiting. */
export function aguardandoValido(waitingMs: number): boolean {
  return waitingMs <= SLA_MAX_IDADE_MS;
}
