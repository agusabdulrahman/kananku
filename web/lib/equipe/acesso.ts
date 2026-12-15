import { cookies } from 'next/headers';
import { cache } from 'react';
import type { Contacts } from '../contacts';
import { slugsIrmaosDeDm } from '../dm-irmaos';
import { credenciaisDoDono } from './autenticar';
import { contatosDeIdentidade, slugsExistentes } from './identidade';
import { chaveDeSessao, lerSessao, SESSION_COOKIE } from './sessao';
import { acharUsuario, type Usuario } from './usuarios';

export class ErroHttp extends Error {
  constructor(
    public status: number,
    mensagem: string,
  ) {
    super(mensagem);
  }
}

export interface Atendente {
  usuario: Usuario;
  /** Released slugs already with their DM siblings (phone × LID). */
  chats: Set<string>;
}

/** WhatsApp sometimes splits the same person private chat into phone and LID: both count. */
export function chatsEfetivos(chats: string[], c: Contacts, existentes: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const slug of chats) for (const s of slugsIrmaosDeDm(slug, c, existentes)) out.add(s);
  for (const slug of chats) out.add(slug);
  return out;
}

/** Slugs of the same conversation (DM split into phone × LID) that the agent may see, itself included. */
export function irmaosPermitidos(
  chats: ReadonlySet<string>,
  slug: string,
  c: Contacts,
  existentes: ReadonlySet<string>,
): string[] {
  const out = slugsIrmaosDeDm(slug, c, existentes).filter((s) => s === slug || chats.has(s));
  return out.includes(slug) ? out : [slug, ...out];
}

/**
 * Slug that represents the conversation among DM siblings: the phone one (it is not a
 * known LID and does not point to another number), otherwise the smallest — the same
 * result in any order.
 */
export function slugCanonico(irmaos: string[], c: Contacts): string {
  for (const s of irmaos) {
    const id = /^dm-(\d+)$/.exec(s)?.[1];
    if (id && !c.lids.has(id) && (c.phones.get(id) ?? id) === id) return s;
  }
  return [...irmaos].sort()[0] ?? '';
}

async function atendentePeloToken(token: string | undefined): Promise<Atendente | null> {
  const cred = credenciaisDoDono();
  const chave = chaveDeSessao();
  if (!cred || !chave || !token) return null;
  const s = lerSessao(token, chave);
  if (!s || s.p !== 'atendente') return null;
  const usuario = await acharUsuario(s.u);
  if (!usuario || !usuario.ativo || usuario.versao !== s.v) return null;
  const temDm = usuario.chats.some((c) => c.startsWith('dm-'));
  const chats = temDm
    ? chatsEfetivos(usuario.chats, await contatosDeIdentidade(), await slugsExistentes())
    : new Set(usuario.chats);
  return { usuario, chats };
}

/**
 * Area routes revalidate the session on their own (they do not rely only on the
 * proxy). The cookie comes from `cookies()`, the same reader as the proxy and the pages.
 */
export async function atendenteDoPedido(): Promise<Atendente> {
  const a = await atendentePeloToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!a) throw new ErroHttp(401, 'Autenticação necessária.');
  return a;
}

/** Layout and page of the same render share the same check. */
export const atendenteDaPagina = cache(async (): Promise<Atendente | null> => {
  return atendentePeloToken((await cookies()).get(SESSION_COOKIE)?.value);
});

/** `irmaosPermitidos` with contacts and collector directories (cached); a group does not pay for the read. */
export async function irmaosLiberados(a: Atendente, slug: string): Promise<string[]> {
  if (!/^dm-\d+$/.test(slug)) return [slug];
  return irmaosPermitidos(a.chats, slug, await contatosDeIdentidade(), await slugsExistentes());
}

/** A chat outside the list answers as nonexistent. */
export function exigirChat(a: Atendente, slug: string): void {
  if (!a.chats.has(slug)) throw new ErroHttp(404, 'não encontrado');
}

export function respostaDeErro(e: unknown): Response {
  if (e instanceof ErroHttp) return Response.json({ error: e.message }, { status: e.status });
  console.error('[atendimento]', e);
  return Response.json({ error: 'erro interno' }, { status: 500 });
}

/** Canonical slug of each released chat (groups the split DM in the list and in awaiting). */
export async function canonicoDoAtendente(a: Atendente): Promise<(slug: string) => string> {
  if (![...a.chats].some((s) => s.startsWith('dm-'))) return (s) => s;
  const [c, existentes] = await Promise.all([contatosDeIdentidade(), slugsExistentes()]);
  return (slug) => (/^dm-\d+$/.test(slug) ? slugCanonico(irmaosPermitidos(a.chats, slug, c, existentes), c) : slug);
}
