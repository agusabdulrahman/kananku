import type { Contacts } from "./contacts";
import type { MessageView } from "./data";

/**
 * A DM can exist in TWO directories: `dm-<phone>` and `dm-<lid>` (the
 * WhatsApp identifies the same contact by both, depending on the moment). The
 * collector reconciler merges this over time, but until then whoever reads just one
 * of the slugs loses half the conversation. Here the read sees both.
 */

const DM = /^dm-(\d+)$/;

/** Canonical phone of a user-part: mapped in the sidecar, or the id itself if it is not a LID. */
function telefoneDe(c: Contacts, userPart: string): string | null {
  const p = c.phones.get(userPart);
  if (p) return p;
  if (c.lids.has(userPart)) return null;
  return /^\d{8,}$/.test(userPart) ? userPart : null;
}

/**
 * DM slugs that are the SAME person as `slug` (phone first), limited
 * to those that exist in the collector. A group, a LID with no known phone or a slug with no
 * sibling return only the slug itself.
 */
export function slugsIrmaosDeDm(
  slug: string,
  c: Contacts,
  existentes: ReadonlySet<string>,
): string[] {
  const m = DM.exec(slug);
  if (!m?.[1]) return [slug];
  const tel = telefoneDe(c, m[1]);
  if (!tel) return [slug];
  const partes = new Set<string>([tel, m[1]]);
  for (const [userPart, phone] of c.phones) if (phone === tel) partes.add(userPart);
  const out = [...partes].map((p) => `dm-${p}`).filter((s) => s === slug || existentes.has(s));
  return out.length ? out : [slug];
}

/** Joins several lists by id (without duplicating) and sorts by timestamp. */
export function fundirMensagens<T extends Pick<MessageView, 'id' | 'timestamp'>>(listas: T[][]): T[] {
  const porId = new Map<string, T>();
  for (const lista of listas) for (const m of lista) if (!porId.has(m.id)) porId.set(m.id, m);
  return [...porId.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}
