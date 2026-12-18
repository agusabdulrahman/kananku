/**
 * State of the humanized delivery queue. Pure: clock and rng come in as
 * parameters, no timers or I/O; the worker (fila.ts) is what schedules and
 * persists. One live ticket per chat; transitions record `atualizadoEm`.
 */
import type { MetaEnvio } from '../core/message.js';

export type EstadoTicket = 'agendado' | 'entregando' | 'entregue' | 'cancelado' | 'interrompido';
export type MotivoTicket =
  | 'mensagem_nova'
  | 'operador_respondeu'
  | 'reinicio'
  | 'falha'
  | 'substituido'
  | 'operador';
export type Urgencia = 'agora' | 'normal' | 'calma';
export type Regime = 'agora' | 'ativa' | 'fria';
export type OrigemTicket = 'mcp' | 'despacho' | 'api';

export interface OptsTicket {
  /** Who asked (stamped on the sent messages), e.g. the panel's AI auto-send. */
  meta?: MetaEnvio;
  typos: boolean;
  umBalao: boolean;
  citar?: string;
  urgencia: Urgencia;
}

export interface Ticket {
  id: string;
  jid: string;
  slug: string;
  baloes: string[];
  texto: string;
  opts: OptsTicket;
  origem: OrigemTicket;
  criadoEm: number;
  /** When the read receipt goes out (ms epoch). */
  lerEm: number;
  /** When typing starts (ms epoch). */
  entregarEm: number;
  estado: EstadoTicket;
  motivo?: MotivoTicket;
  regime: Regime;
  previsao_s: number;
  enviados: number;
  total: number;
  /** Estimate of how long the delivery takes once typing starts (s). */
  duracao_s: number;
  /** When typing started (ms epoch); absent while scheduled. */
  iniciadoEm?: number;
  mensagensNovas: number;
  tentativas: number;
  lido: boolean;
  atualizadoEm: number;
}

/** Request refused before becoming a ticket (nothing to send, everything repeated): the caller's error, not the collector's. */
export class RecusaEnvio extends Error {
  override name = 'RecusaEnvio';
}

/** A bubble equal to an account message sent less than this ago does not go out again. */
export const JANELA_REPETIDO_MS = 30 * 60_000;
const CPS_ESTIMATIVA = 3;
const PAUSA_ESTIMADA_S = 3;

/** Compares bubbles ignoring case, spaces and trailing punctuation. */
export function normalizarBalao(t: string): string {
  return t
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\s.!?…]+$/u, '');
}

/**
 * Separates what has not been said yet: a bubble identical (normalized) to a recent
 * account text is discarded, so no caller can send the
 * same message twice.
 */
export function filtrarRepetidos(
  baloes: string[],
  recentes: string[],
): { mantidos: string[]; descartados: string[] } {
  const vistos = new Set(recentes.map(normalizarBalao).filter(Boolean));
  const mantidos: string[] = [];
  const descartados: string[] = [];
  for (const b of baloes) (vistos.has(normalizarBalao(b)) ? descartados : mantidos).push(b);
  return { mantidos, descartados };
}

/** Typing at the given pace plus a pause per bubble, in whole seconds. */
export function estimarDuracao(baloes: string[], cps: number = CPS_ESTIMATIVA): number {
  const chars = baloes.reduce((a, b) => a + b.length, 0);
  return Math.round(chars / Math.max(cps, 0.5) + baloes.length * PAUSA_ESTIMADA_S);
}

export interface EstadoFila {
  versao: 1;
  tickets: Ticket[];
  /** jid → { ate, desde }: client typing (composing), renewed at each step. */
  clienteDigitando: Record<string, { ate: number; desde: number }>;
  /** Last delivery start (anti-machine-gun across chats). */
  ultimoInicio: number;
}

export const CONFIG_FILA = {
  maxSimultaneas: 2,
  intervaloEntreChats_ms: 15_000,
  adiarMensagemNovaMin_ms: 20_000,
  adiarMensagemNovaMax_ms: 45_000,
  digitandoPasso_ms: 6_000,
  tetoEsperaDigitando_ms: 60_000,
  retomadaAposReinicio_ms: 5_000,
  retryFalha_ms: 60_000,
  maxTentativas: 3,
  reterTerminais_ms: 24 * 3600_000,
  maxTickets: 200,
};

export type RefTicket = { jid?: string; ticket?: string };

export function novoEstado(): EstadoFila {
  return { versao: 1, tickets: [], clienteDigitando: {}, ultimoInicio: 0 };
}

export function novoTicket(p: {
  id: string;
  jid: string;
  slug: string;
  baloes: string[];
  opts: OptsTicket;
  origem: OrigemTicket;
  criadoEm: number;
  lerEm: number;
  entregarEm: number;
  regime: Regime;
  /** Typing pace from the chat profile, for the duration estimate. */
  cps?: number;
}): Ticket {
  const { cps, ...resto } = p;
  return {
    ...resto,
    texto: p.baloes.join('\n\n'),
    estado: 'agendado',
    previsao_s: Math.max(0, Math.round((p.entregarEm - p.criadoEm) / 1000)),
    enviados: 0,
    total: p.baloes.length,
    duracao_s: estimarDuracao(p.baloes, cps),
    mensagensNovas: 0,
    tentativas: 0,
    lido: false,
    atualizadoEm: p.criadoEm,
  };
}

export const terminal = (t: Ticket): boolean =>
  t.estado === 'entregue' || t.estado === 'cancelado' || t.estado === 'interrompido';

export function ticketVivo(e: EstadoFila, jid: string): Ticket | undefined {
  return e.tickets.find((t) => t.jid === jid && !terminal(t));
}

/** By id, or the jid's LIVE ticket (the most recent terminal one if none is live). */
export function acharTicket(e: EstadoFila, ref: RefTicket): Ticket | undefined {
  if (ref.ticket) return e.tickets.find((t) => t.id === ref.ticket);
  if (!ref.jid) return undefined;
  return ticketVivo(e, ref.jid) ?? [...e.tickets].reverse().find((t) => t.jid === ref.jid);
}

export function enfileirar(
  e: EstadoFila,
  t: Ticket,
  agora: number,
): { substituiu?: string; anterior?: Ticket } {
  const vivo = ticketVivo(e, t.jid);
  if (vivo) fechar(vivo, 'cancelado', 'substituido', agora);
  e.tickets.push(t);
  return vivo ? { substituiu: vivo.id, anterior: vivo } : {};
}

function fechar(
  t: Ticket,
  estado: EstadoTicket,
  motivo: MotivoTicket | undefined,
  agora: number,
): void {
  t.estado = estado;
  if (motivo) t.motivo = motivo;
  t.atualizadoEm = agora;
}

function clienteQuieto(e: EstadoFila, jid: string, agora: number): boolean {
  const d = e.clienteDigitando[jid];
  if (!d) return true;
  if (d.ate <= agora) return true;
  // Typing for longer than the ceiling: delivers anyway.
  return agora - d.desde > CONFIG_FILA.tetoEsperaDigitando_ms;
}

/** Scheduled tickets whose read receipt can go out now. */
export function proximosParaLer(e: EstadoFila, agora: number): Ticket[] {
  return e.tickets.filter((t) => t.estado === 'agendado' && !t.lido && t.lerEm <= agora);
}

/** The next ticket to start typing, or null if none can right now. */
export function proximo(e: EstadoFila, agora: number): Ticket | null {
  const entregando = e.tickets.filter((t) => t.estado === 'entregando').length;
  if (entregando >= CONFIG_FILA.maxSimultaneas) return null;
  if (e.ultimoInicio && agora - e.ultimoInicio < CONFIG_FILA.intervaloEntreChats_ms) return null;
  const prontos = e.tickets
    .filter(
      (t) => t.estado === 'agendado' && t.entregarEm <= agora && clienteQuieto(e, t.jid, agora),
    )
    .sort((a, b) => a.entregarEm - b.entregarEm);
  return prontos[0] ?? null;
}

/** True if there is an overdue scheduled ticket only waiting on the cap/interval/client; the worker needs to re-evaluate soon. */
export function haPendenteVencido(e: EstadoFila, agora: number): boolean {
  return e.tickets.some((t) => t.estado === 'agendado' && t.entregarEm <= agora);
}

export function adiar(e: EstadoFila, jid: string, ate: number): Ticket | null {
  const t = ticketVivo(e, jid);
  if (!t || t.estado !== 'agendado') return null;
  if (ate > t.entregarEm) t.entregarEm = ate;
  if (t.lerEm > t.entregarEm) t.lerEm = t.entregarEm;
  return t;
}

/**
 * Client spoke in the chat: a scheduled ticket postpones (and counts; the worker interrupts at
 * delivery time if `mensagensNovas > 0`), a delivering one interrupts right away.
 */
export function registrarMensagemNova(
  e: EstadoFila,
  jid: string,
  agora: number,
  rng: () => number,
): Ticket | null {
  const t = ticketVivo(e, jid);
  if (!t) return null;
  if (t.estado === 'entregando') {
    fechar(t, 'interrompido', 'mensagem_nova', agora);
    return t;
  }
  t.mensagensNovas += 1;
  const extra =
    CONFIG_FILA.adiarMensagemNovaMin_ms +
    rng() * (CONFIG_FILA.adiarMensagemNovaMax_ms - CONFIG_FILA.adiarMensagemNovaMin_ms);
  adiar(e, jid, agora + Math.round(extra));
  t.atualizadoEm = agora;
  return t;
}

export function interromper(
  e: EstadoFila,
  ref: RefTicket,
  motivo: MotivoTicket,
  agora: number,
): Ticket | null {
  const t = acharTicket(e, ref);
  if (!t || terminal(t)) return null;
  fechar(t, 'interrompido', motivo, agora);
  return t;
}

export function cancelar(e: EstadoFila, ref: RefTicket, agora: number): Ticket | null {
  const t = acharTicket(e, ref);
  if (!t || terminal(t)) return null;
  fechar(t, 'cancelado', 'operador', agora);
  return t;
}

export function marcarLido(e: EstadoFila, id: string, agora: number): void {
  const t = e.tickets.find((x) => x.id === id);
  if (t) {
    t.lido = true;
    t.atualizadoEm = agora;
  }
}

export function marcarEntregando(e: EstadoFila, id: string, agora: number): Ticket | null {
  const t = e.tickets.find((x) => x.id === id);
  if (!t || t.estado !== 'agendado') return null;
  t.estado = 'entregando';
  t.iniciadoEm = agora;
  t.tentativas += 1;
  t.atualizadoEm = agora;
  e.ultimoInicio = agora;
  return t;
}

/** A bubble went out: the count stays right even if the ticket is closed before the end. */
export function marcarProgresso(e: EstadoFila, id: string, enviados: number, agora: number): void {
  const t = e.tickets.find((x) => x.id === id);
  if (!t) return;
  t.enviados = enviados;
  t.atualizadoEm = agora;
}

export function marcarEntregue(e: EstadoFila, id: string, enviados: number, agora: number): void {
  const t = e.tickets.find((x) => x.id === id);
  if (!t) return;
  t.enviados = enviados;
  // Interrupted/cancelled midway already closed with the right reason: only updates the count.
  if (t.estado === 'entregando') fechar(t, 'entregue', undefined, agora);
  else t.atualizadoEm = agora;
}

export function marcarFalha(e: EstadoFila, id: string, enviados: number, agora: number): void {
  const t = e.tickets.find((x) => x.id === id);
  if (!t) return;
  t.enviados = enviados;
  if (t.estado !== 'entregando') return;
  if (enviados === 0 && t.tentativas < CONFIG_FILA.maxTentativas) {
    t.estado = 'agendado';
    t.entregarEm = agora + CONFIG_FILA.retryFalha_ms;
    t.atualizadoEm = agora;
    return;
  }
  fechar(t, 'interrompido', 'falha', agora);
}

export function clienteDigitando(e: EstadoFila, jid: string, agora: number): void {
  const d = e.clienteDigitando[jid];
  const desde = d && d.ate > agora ? d.desde : agora;
  e.clienteDigitando[jid] = { ate: agora + CONFIG_FILA.digitandoPasso_ms, desde };
}

export function clienteParou(e: EstadoFila, jid: string): void {
  delete e.clienteDigitando[jid];
}

export function aoReiniciar(e: EstadoFila, agora: number): void {
  e.clienteDigitando = {};
  e.ultimoInicio = 0;
  for (const t of e.tickets) {
    if (t.estado === 'entregando') fechar(t, 'interrompido', 'reinicio', agora);
    else if (t.estado === 'agendado' && t.entregarEm <= agora) {
      t.entregarEm = agora + CONFIG_FILA.retomadaAposReinicio_ms;
      t.lerEm = t.entregarEm;
      t.atualizadoEm = agora;
    }
  }
}

/** Next instant the worker needs to wake up (ms epoch), or null. */
export function proximoDisparo(e: EstadoFila): number | null {
  let min: number | null = null;
  for (const t of e.tickets) {
    if (t.estado !== 'agendado') continue;
    const cand = t.lido ? t.entregarEm : Math.min(t.lerEm, t.entregarEm);
    if (min === null || cand < min) min = cand;
  }
  return min;
}

export function podar(e: EstadoFila, agora: number): void {
  e.tickets = e.tickets.filter(
    (t) => !terminal(t) || agora - t.atualizadoEm < CONFIG_FILA.reterTerminais_ms,
  );
  if (e.tickets.length > CONFIG_FILA.maxTickets) {
    const vivos = e.tickets.filter((t) => !terminal(t));
    const mortos = e.tickets.filter(terminal).slice(-(CONFIG_FILA.maxTickets - vivos.length));
    e.tickets = [...mortos, ...vivos].sort((a, b) => a.criadoEm - b.criadoEm);
  }
}
