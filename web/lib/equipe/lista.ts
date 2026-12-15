import type { GroupSummary } from '../data';

/**
 * Support agent chat list: only the released ones, without the owner organization
 * state (tags, muted, pinned, archived), in recency order. A DM
 * split into phone × LID becomes a single item, on the `canonicoDe` slug: unread
 * summed, preview and time from the most recent side.
 */
export function listaDoAtendente(
  grupos: GroupSummary[],
  chats: ReadonlySet<string>,
  canonicoDe: (slug: string) => string = (s) => s,
): GroupSummary[] {
  const porConversa = new Map<string, GroupSummary[]>();
  for (const g of grupos) {
    if (!chats.has(g.slug)) continue;
    const k = canonicoDe(g.slug);
    porConversa.set(k, [...(porConversa.get(k) ?? []), g]);
  }
  const out: GroupSummary[] = [];
  for (const [slug, membros] of porConversa) {
    const recente = membros.reduce((a, b) => ((b.lastTimestamp ?? '') > (a.lastTimestamp ?? '') ? b : a));
    const canonico = membros.find((m) => m.slug === slug);
    const { etiquetas: _e, muted: _m, pinned: _p, pinnedAt: _pa, archived: _a, ...resto } = recente;
    out.push({
      ...resto,
      slug,
      name: canonico?.name ?? recente.name,
      avatarPath: canonico?.avatarPath ?? membros.find((m) => m.avatarPath)?.avatarPath ?? null,
      unread: membros.reduce((n, m) => n + m.unread, 0),
      // Maximum, not a sum: the same id may be in both siblings and it can only be
      // de-duplicated by reading the records; the larger one is the floor without double counting.
      messageCount: Math.max(...membros.map((m) => m.messageCount)),
    });
  }
  return out.sort((a, b) => (b.lastTimestamp ?? '').localeCompare(a.lastTimestamp ?? ''));
}
