/**
 * Pure core of the daily group report scheduler: decides which groups are due.
 * No I/O and no clock of its own: the Relatorio loop injects both.
 */

export interface ReportSettings {
  enabled: boolean;
  /** "HH:MM" in `timezone`. */
  time: string;
  timezone: string;
  /** 0 = Sunday … 6 = Saturday (in `timezone`). */
  days: number[];
  recipients: string[];
  skipIfEmpty: boolean;
  lastSentDay?: string | undefined;
}

export interface ReportGroup {
  id: string;
  name: string;
  slug?: string | undefined;
  watch: boolean;
  report?: ReportSettings | undefined;
}

/** Sends after the scheduled time only count inside this window (no 3 am surprises after downtime). */
export const CATCH_UP_WINDOW_MIN = 120;

export interface LocalMoment {
  /** YYYY-MM-DD in the zone. */
  day: string;
  /** Minutes since local midnight. */
  minutes: number;
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** What time it is in `timezone` at `ms`. */
export function localMoment(ms: number, timezone: string): LocalMoment {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? '';
  return {
    day: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
    weekday: WEEKDAYS.indexOf(get('weekday')),
  };
}

function minutesOf(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/**
 * Groups whose report should go out now: monitored, enabled, with recipients, on an allowed
 * weekday, past the scheduled time (but inside the catch-up window) and not yet sent today.
 * Returns the day to report on, so the caller does not have to recompute it.
 */
export function dueReports(groups: ReportGroup[], nowMs: number): Array<{ group: ReportGroup; day: string }> {
  const out: Array<{ group: ReportGroup; day: string }> = [];
  for (const group of groups) {
    const r = group.report;
    if (!group.watch || !r?.enabled || r.recipients.length === 0) continue;
    const now = localMoment(nowMs, r.timezone);
    if (!r.days.includes(now.weekday)) continue;
    if (r.lastSentDay === now.day) continue;
    const late = now.minutes - minutesOf(r.time);
    if (late < 0 || late > CATCH_UP_WINDOW_MIN) continue;
    out.push({ group, day: now.day });
  }
  return out;
}

/**
 * WhatsApp JID of a recipient phone number. Mirrors the panel's normalization, so a number saved
 * before it existed ("0812…") still reaches the right account: leading 0 becomes 62 (Indonesia),
 * "00" is dropped, a stray 0 after 62 is removed.
 */
export function jidOfPhone(phone: string): string {
  let d = phone.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = `62${d.slice(1)}`;
  if (d.startsWith('620')) d = `62${d.slice(3)}`;
  return `${d}@s.whatsapp.net`;
}
