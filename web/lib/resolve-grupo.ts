import { slugify } from './slug';

/** A group from groups.config.json (only the fields that matter for resolution). */
export interface GroupRef {
  id: string; // jid '<...>@g.us'
  name: string;
  /** Stable slug persisted by the collector (survives renames). */
  slug?: string;
}

/**
 * Resolves a group by the identifier the agent passed — jid, exact name OR
 * slug — to the group jid. PURE function (receives the already-loaded list) to be
 * testable without I/O.
 *
 * Why slug: the read tools (ler_mensagens/buscar/listar_grupos) use
 * slug (the folder name in data/), so it is natural for the agent to pass a slug in
 * responder too. The config has id+name but NOT slug, so we slugify the name
 * to match. Without this, responder({grupo:"acme-corp"}) or any group with an
 * accented/emoji/multi-word name would fail silently — it only matched by
 * "near-miss" when the slug was identical to the exact name.
 */
export function matchGrupo(grupo: string, groups: GroupRef[]): GroupRef | null {
  const g = grupo.trim();
  // 1) id (jid) or EXACT name.
  const exact = groups.find((x) => x.id === g || x.name === g);
  if (exact) return exact;
  // 2) slug — the persisted one (stable across renames) OR the one derived from the current name.
  const wanted = slugify(g);
  return groups.find((x) => x.slug === wanted || slugify(x.name) === wanted) ?? null;
}

/** Canonical slug of a resolved group: the persisted one, or the one derived from the name. */
export function canonicalSlug(ref: GroupRef): string {
  return ref.slug ?? slugify(ref.name);
}

/**
 * Translates the identifier the agent passed (slug, exact name, new name of a
 * renamed group or jid) into the stable directory slug in data/. If the input was
 * already the slug, returns only the slug; if it was translated, returns `nota_slug` so the
 * agent knows where the read came from. Pure (receives the already-loaded list).
 */
export function slugDoChat(grupo: string, groups: GroupRef[]): { slug: string; nota_slug?: string } {
  const match = matchGrupo(grupo, groups);
  if (!match) return { slug: grupo };
  const slug = canonicalSlug(match);
  return slug !== grupo ? { slug, nota_slug: `reading "${slug}" (stable slug of "${grupo}")` } : { slug };
}
