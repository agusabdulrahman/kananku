import { open, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { cache } from 'react';
import {
  type AguardandoOk,
  type ConversaFila,
  type DadosFila,
  type EntregaViva,
  type EsperaFila,
  type EventoEntrega,
  OK_VALIDO_MS,
} from './caixa';
import { type GroupSummary, listGroups } from './data';
import { listarDespachos } from './despacho-store';
import { buildInbox, type InboxItem } from './inbox';
import { CONTROL_URL, DATA_DIR } from './paths';

/**
 * Inbox data read on the server (layout and route). The pure part lives in
 * `./caixa`; here we only join what comes from disk and from the collector.
 */

/** Conversation list once per render: the rail and the queue share the same read. */
export const conversasDaRequisicao = cache(() => listGroups());

export function paraEspera(i: InboxItem): EsperaFila {
  return { slug: i.slug, nome: i.groupName, motivo: i.reason, de: i.who, previa: i.preview, desde: i.waitingSince };
}

export function paraConversa(g: GroupSummary): ConversaFila {
  return {
    slug: g.slug,
    nome: g.name,
    avatarPath: g.avatarPath,
    previa: g.lastPreview,
    ultimaEm: g.lastTimestamp,
    naoLidas: g.unread,
    fixada: Boolean(g.pinned),
    silenciada: Boolean(g.muted),
    arquivada: Boolean(g.archived),
    etiquetas: g.etiquetas ?? [],
  };
}

export interface IaDaCaixa {
  entregas: EntregaViva[];
  aguardandoOk: AguardandoOk[];
}

/** A collector that is down must not hold up the screen: the AI queue disappears, the rest shows. */
const ESPERA_COLETOR_MS = 1500;

async function entregasVivas(): Promise<EntregaViva[]> {
  try {
    const res = await fetch(`${CONTROL_URL}/entregas`, { cache: 'no-store', signal: AbortSignal.timeout(ESPERA_COLETOR_MS) });
    if (!res.ok) return [];
    const data = (await res.json()) as { entregas?: Array<Partial<EntregaViva>> };
    return (data.entregas ?? [])
      .filter((e): e is EntregaViva => typeof e.ticket === 'string' && typeof e.slug === 'string' && typeof e.estado === 'string')
      .map((e) => ({
        ticket: e.ticket,
        slug: e.slug,
        estado: e.estado,
        enviados: Number(e.enviados) || 0,
        total: Number(e.total) || 0,
        entregarEm: String(e.entregarEm ?? ''),
      }));
  } catch {
    return [];
  }
}

/** One day of slack beyond the question validity: the pass comes in the operator timezone, not UTC. */
const JANELA_DESPACHO_MS = OK_VALIDO_MS + 24 * 60 * 60_000;

/** Triage questions for the client still waiting for the operator "ok N" (only the recent ones). */
async function perguntasPendentes(): Promise<AguardandoOk[]> {
  const out: AguardandoOk[] = [];
  const desde = `${new Date(Date.now() - JANELA_DESPACHO_MS).toISOString().slice(0, 10)}T0000`;
  for (const arquivo of await listarDespachos({ desde })) {
    for (const item of arquivo.itens) {
      if (item.acao !== 'enviar' || item.executadoEm) continue;
      out.push({ slug: item.slug, n: item.n, texto: item.texto ?? item.titulo, desde: arquivo.criadoEm });
    }
  }
  // Newest first: the queue shows one line per chat.
  return out.sort((a, b) => b.desde.localeCompare(a.desde));
}

/** Owner queue: who is waiting, the conversations and what the AI is doing. */
export async function filaDoDono(): Promise<DadosFila> {
  const [inbox, grupos, ia] = await Promise.all([buildInbox(), conversasDaRequisicao(), iaDaCaixa()]);
  return {
    esperando: inbox.map(paraEspera),
    conversas: grupos.map(paraConversa),
    entregas: ia.entregas,
    aguardandoOk: ia.aguardandoOk,
    geradoEm: Date.now(),
  };
}

/**
 * Queue of those who handle support: only the released chats. "Muted" is the owner's
 * organization and does not take anyone off the queue; a DM split into phone × LID is a single conversation.
 */
export async function filaDaEquipe(
  chats: ReadonlySet<string>,
  canonicoDe: (slug: string) => string,
  lista: GroupSummary[],
): Promise<DadosFila> {
  const inbox = await buildInbox({ slugs: chats, ignorarSilenciados: true, canonicoDe });
  return { esperando: inbox.map(paraEspera), conversas: lista.map(paraConversa), entregas: [], aguardandoOk: [], geradoEm: Date.now() };
}

/** What the AI is doing now: deliveries in the queue and questions awaiting the OK. */
export async function iaDaCaixa(): Promise<IaDaCaixa> {
  const [entregas, aguardandoOk] = await Promise.all([entregasVivas(), perguntasPendentes().catch(() => [])]);
  return { entregas, aguardandoOk };
}

/** The deliveries record only grows: reads its end (enough for weeks of conversation). */
const TETO_REGISTRO = 4 * 1024 * 1024;

async function fimDoRegistro(caminho: string, tamanho: number): Promise<string> {
  const h = await open(caminho, 'r');
  try {
    const inicio = Math.max(0, tamanho - TETO_REGISTRO);
    const buf = Buffer.alloc(tamanho - inicio);
    await h.read(buf, 0, buf.length, inicio);
    const texto = buf.toString('utf8');
    // Started mid-line: drop the fragment.
    return inicio > 0 ? texto.slice(texto.indexOf('\n') + 1) : texto;
  } finally {
    await h.close();
  }
}

function paraEvento(linha: string): EventoEntrega | null {
  try {
    const e = JSON.parse(linha) as Partial<EventoEntrega>;
    if (typeof e.slug !== 'string' || typeof e.ticket !== 'string' || typeof e.estado !== 'string' || typeof e.ts !== 'string') return null;
    return {
      ts: e.ts,
      ticket: e.ticket,
      slug: e.slug,
      estado: e.estado,
      motivo: typeof e.motivo === 'string' ? e.motivo : null,
      enviados: Number(e.enviados) || 0,
      total: Number(e.total) || 0,
      iniciadoEm: typeof e.iniciadoEm === 'string' ? e.iniciadoEm : null,
    };
  } catch {
    return null; // line cut mid-write
  }
}

/** Read cached until the record changes size or date: the conversation polls every 10 s. */
let registro: { mtimeMs: number; size: number; eventos: EventoEntrega[] } | null = null;

/** Transitions of the AI deliveries in a conversation, since an instant (the record the collector writes). */
export async function eventosDaConversa(slug: string, desde = ''): Promise<EventoEntrega[]> {
  const caminho = join(DATA_DIR, '.entregas.jsonl');
  try {
    const st = await stat(caminho);
    if (!registro || registro.mtimeMs !== st.mtimeMs || registro.size !== st.size) {
      const eventos = (await fimDoRegistro(caminho, st.size))
        .split('\n')
        .map(paraEvento)
        .filter((e): e is EventoEntrega => e !== null);
      registro = { mtimeMs: st.mtimeMs, size: st.size, eventos };
    }
  } catch {
    return [];
  }
  return registro.eventos.filter((e) => e.slug === slug && (!desde || e.ts >= desde));
}
