import { type MessageView, readGroupMessages, readGroupRecords } from '../data';
import { fundirMensagens } from '../dm-irmaos';

interface Leitor {
  registros(slug: string): Promise<Array<{ id: string; timestamp: string }>>;
  mensagens(slug: string, o: { limit: number; before?: string }): Promise<MessageView[]>;
}

const PADRAO: Leitor = { registros: readGroupRecords, mensagens: readGroupMessages };

/**
 * Message window of a conversation that may be in several slugs (a DM
 * split into phone × LID). With a single slug, it is the usual read. With
 * siblings, each contributes its last `limit` before the cut, the
 * lists are merged by id and the last `limit` by timestamp remain. The
 * `before` (id) becomes a time cut: in the sibling that has the anchor the id applies, in the
 * others its timestamp applies. An anchor in no sibling = end of pagination.
 */
export async function janelaDaConversa(
  slugs: string[],
  o: { limit: number; before?: string },
  ler: Leitor = PADRAO,
): Promise<MessageView[]> {
  if (slugs.length <= 1) return ler.mensagens(slugs[0] ?? '', o);
  const registros = new Map<string, Array<{ id: string; timestamp: string }>>();
  await Promise.all(slugs.map(async (s) => registros.set(s, await ler.registros(s))));

  let corte: string | null = null;
  let dono: string | null = null;
  if (o.before) {
    for (const s of slugs) {
      const r = registros.get(s)?.find((x) => x.id === o.before);
      if (r) {
        corte = r.timestamp;
        dono = s;
        break;
      }
    }
    if (!corte) return [];
  }

  const listas = await Promise.all(
    slugs.map(async (s) => {
      if (!corte || s === dono) return ler.mensagens(s, o);
      const rs = registros.get(s) ?? [];
      const idx = rs.findIndex((x) => x.timestamp >= (corte as string));
      if (idx === 0) return [];
      return ler.mensagens(s, idx < 0 ? { limit: o.limit } : { limit: o.limit, before: rs[idx]?.id });
    }),
  );
  return fundirMensagens(listas).slice(-o.limit);
}

/** Total unique messages of the conversation (the same id in two siblings counts once). */
export async function totalDaConversa(slugs: string[], ler: Pick<Leitor, 'registros'> = PADRAO): Promise<number> {
  if (slugs.length <= 1) return (await ler.registros(slugs[0] ?? '')).length;
  const ids = new Set<string>();
  for (const rs of await Promise.all(slugs.map((s) => ler.registros(s)))) for (const r of rs) ids.add(r.id);
  return ids.size;
}
