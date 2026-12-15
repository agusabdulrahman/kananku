import { readGroupsConfig } from '../config';
import { type Contacts, sendableDmJid } from '../contacts';
import { readGroupRecords } from '../data';
import { canonicalSlug, type GroupRef } from '../resolve-grupo';
import { contatosDeIdentidade } from './identidade';

interface Deps {
  contatos(): Promise<Contacts>;
  grupos(): Promise<GroupRef[]>;
  /** Records written in the chat directory. */
  registros(slug: string): Promise<Array<{ groupJid: string; timestamp: string }>>;
}

const PADRAO: Deps = { contatos: contatosDeIdentidade, grupos: readGroupsConfig, registros: readGroupRecords };

/**
 * Send jid from the slug — the support agent never provides a number or jid.
 * DM: same rule as the MCP (a LID becomes the known phone). Group: the group jid
 * of the newest record written in the directory itself (the chat identity,
 * as in the owner composer); the slug derived from the name may coincide with
 * another group. Only with no records does groups.config apply, by the persisted slug or
 * derived; if more than one group has this slug, nothing goes out.
 */
export async function destinoDoSlug(slug: string, deps: Deps = PADRAO): Promise<string | null> {
  const dm = /^dm-(\d+)$/.exec(slug);
  if (dm?.[1]) return sendableDmJid(await deps.contatos(), dm[1]);
  let novo: { groupJid: string; timestamp: string } | null = null;
  for (const r of await deps.registros(slug)) {
    if (r.groupJid?.endsWith('@g.us') && (!novo || r.timestamp > novo.timestamp)) novo = r;
  }
  if (novo) return novo.groupJid;
  const ids = (await deps.grupos()).filter((g) => canonicalSlug(g) === slug).map((g) => g.id);
  return ids.length === 1 ? (ids[0] ?? null) : null;
}
