import { cache } from 'react';
import { type GroupSummary, listGroups } from '../data';
import { type Atendente, atendenteDaPagina, canonicoDoAtendente } from './acesso';
import { listaDoAtendente } from './lista';
import { lerVisto } from './visto';

export interface PaginaDoAtendente {
  a: Atendente;
  /** Canonical slug of each released chat (a split DM becomes one). */
  canonicoDe: (slug: string) => string;
}

/** Session and grouping of the area, once per render (layout and page share it). */
export const paginaDoAtendente = cache(async (): Promise<PaginaDoAtendente | null> => {
  const a = await atendenteDaPagina();
  if (!a) return null;
  return { a, canonicoDe: await canonicoDoAtendente(a) };
});

/** Sidebar list, with the agent unread count; the conversation takes its name from here. */
export const listaDaPagina = cache(async (): Promise<GroupSummary[] | null> => {
  const p = await paginaDoAtendente();
  if (!p) return null;
  const grupos = await listGroups({ lastSeen: await lerVisto(p.a.usuario.login) });
  return listaDoAtendente(grupos, p.a.chats, p.canonicoDe);
});
