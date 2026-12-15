// Range of combining diacritics (accents) for slug normalization.
const COMBINING_MARKS = /[̀-ͯ]/g;

/** Converts free text into a slug safe for folder/file names. */
export function slugify(value: string): string {
  const slug = value
    .normalize('NFKD')
    .replace(COMBINING_MARKS, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') // after the previous step no "--" remains
    .slice(0, 80)
    .replace(/-$/g, ''); // the cut at 80 may leave a trailing hyphen
  return slug || 'sem-nome';
}

/**
 * Registry of stable slugs per jid (from groups.config.json). Lives here
 * (a neutral module the collector and mapper already import) so every
 * conversation resolution uses the persisted slug instead of deriving it from the group's current name.
 */
const groupSlugOverrides = new Map<string, string>();

export function setGroupSlugOverrides(entries: ReadonlyMap<string, string>): void {
  groupSlugOverrides.clear();
  for (const [jid, slug] of entries) groupSlugOverrides.set(jid, slug);
}

/** Group conversation slug: the one persisted for the jid, or the one derived from the name. */
export function slugForGroup(jid: string, name: string): string {
  return groupSlugOverrides.get(jid) ?? slugify(name);
}

/** Sortable timestamp: 2026-06-22_14-30-05 (local time). */
export function timestampSlug(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const d = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const t = `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
  return `${d}_${t}`;
}

/**
 * Deterministic file name: date_time_sender_type_id.ext.
 * The `id` (message key) guarantees uniqueness and natural dedup.
 */
export function mediaFileName(
  date: Date,
  senderName: string,
  type: string,
  messageId: string,
  ext: string,
): string {
  const sender = slugify(senderName);
  const safeId = messageId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16) || 'noid';
  return `${timestampSlug(date)}_${sender}_${type}_${safeId}.${ext}`;
}
