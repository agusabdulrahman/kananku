/** Daily AI report settings of a monitored group (stored inside groups.config.json). */
export interface GroupReport {
  enabled: boolean;
  /** Local time in `timezone`, "HH:MM" (24 h). */
  time: string;
  /** IANA time zone the time and the report day are counted in. */
  timezone: ReportTimezone;
  /** Weekdays the report goes out, 0 = Sunday … 6 = Saturday. */
  days: number[];
  /** Recipient phone numbers, digits only with country code (e.g. 5511999990000). */
  recipients: string[];
  /** Skip the send when the group had no messages that day. */
  skipIfEmpty: boolean;
  /** Day (YYYY-MM-DD, in `timezone`) of the last successful send. */
  lastSentDay?: string;
}

/** Indonesian time zones: WIB (UTC+7), WITA (UTC+8), WIT (UTC+9). */
export const REPORT_TIMEZONES = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'] as const;
export type ReportTimezone = (typeof REPORT_TIMEZONES)[number];
export const TIMEZONE_LABELS: Record<ReportTimezone, string> = {
  'Asia/Jakarta': 'WIB (Jakarta, UTC+7)',
  'Asia/Makassar': 'WITA (Makassar, UTC+8)',
  'Asia/Jayapura': 'WIT (Jayapura, UTC+9)',
};

export const DEFAULT_REPORT: GroupReport = {
  enabled: false,
  time: '17:00',
  timezone: 'Asia/Jakarta',
  days: [0, 1, 2, 3, 4, 5, 6],
  recipients: [],
  skipIfEmpty: true,
};

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Default country code (Indonesia): a local number such as 0812… becomes 62812…. */
export const DEFAULT_COUNTRY_CODE = '62';

/**
 * Normalizes a phone number to digits with the country code (what WhatsApp needs). Returns null
 * when it cannot be a valid number. Idempotent, so stored numbers survive another pass.
 *  - "0812-3456-7890"   -> 6281234567890  (local format: leading 0 becomes 62)
 *  - "+62 812 3456 7890" -> 6281234567890
 *  - "62 0812…"          -> 6281234567890  (stray 0 after the country code is dropped)
 *  - "0062812…"          -> 62812…         (00 international prefix)
 *  - "14155550123"       -> as is          (another country: type it with its code)
 */
export function normalizePhone(input: string): string | null {
  let digits = String(input).replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = DEFAULT_COUNTRY_CODE + digits.slice(1);
  if (digits.startsWith(DEFAULT_COUNTRY_CODE + '0')) digits = DEFAULT_COUNTRY_CODE + digits.slice(3);
  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}

/**
 * Validates untrusted input into a clean GroupReport. Never throws: invalid fields fall back to
 * defaults, invalid recipients are dropped, duplicates removed.
 */
export function sanitizeReport(input: unknown): GroupReport {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const time = typeof o.time === 'string' && TIME_RE.test(o.time) ? o.time : DEFAULT_REPORT.time;
  const timezone = REPORT_TIMEZONES.find((z) => z === o.timezone) ?? DEFAULT_REPORT.timezone;
  const days = Array.isArray(o.days)
    ? [...new Set(o.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort()
    : DEFAULT_REPORT.days;
  const recipients = Array.isArray(o.recipients)
    ? [...new Set(o.recipients.map((r) => normalizePhone(String(r))).filter((r): r is string => r !== null))]
    : [];
  const lastSentDay =
    typeof o.lastSentDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.lastSentDay) ? o.lastSentDay : undefined;
  return {
    enabled: o.enabled === true,
    time,
    timezone,
    days: days.length > 0 ? days : DEFAULT_REPORT.days,
    recipients,
    skipIfEmpty: o.skipIfEmpty !== false,
    ...(lastSentDay ? { lastSentDay } : {}),
  };
}
