import { diaBrt, hhmm, minutosBrt } from './agenda-semana';
import type { Contrato } from './contratos';
import { explicarSinal, type LinhaDashboard, type Sinal } from './dashboard';
import type { Evento } from './google/evento';
import { MESES } from './painel';

/**
 * Computations for the Hoje screen: the sentence of the day, the status strip, the signals, the
 * contracts near their end, the AI queue and the agenda of the day. Pure: data and clock
 * come from the caller. Dates and times in Brasília.
 */

const MIN_MS = 60_000;
const H_MS = 60 * MIN_MS;
const DIA_MS = 24 * H_MS;
const QUATRO_HORAS = 4 * H_MS;

const DIAS_DA_SEMANA = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** "Quarta, 7 de outubro". */
export function dataPorExtenso(agoraMs: number): string {
  const dia = diaBrt(agoraMs);
  const semana = DIAS_DA_SEMANA[new Date(`${dia}T00:00:00Z`).getUTCDay()];
  return `${semana}, ${MESES[Number(dia.slice(5, 7)) - 1]} ${Number(dia.slice(8, 10))}`;
}

function contagem(n: number, um: string, varios: string): string {
  return `${n} ${n === 1 ? um : varios}`;
}

/** Joins parts with commas and "e" before the last one. */
function juntar(partes: string[]): string {
  if (partes.length <= 1) return partes[0] ?? '';
  return `${partes.slice(0, -1).join(', ')} and ${partes[partes.length - 1]}`;
}

/**
 * The header sentence. The AI queue and the agenda come from the cloud and may not
 * respond: the unknown part (null) is left out instead of turning into zero.
 */
export function fraseDoDia(p: { esperando: number; comIa: number | null; compromissos: number | null }): string {
  const partes = [
    p.esperando === 0 ? 'Nobody waiting for a reply' : `${contagem(p.esperando, 'client', 'clients')} waiting for a reply`,
  ];
  if (p.comIa !== null) {
    partes.push(p.comIa === 0 ? 'nothing in the AI send queue' : `the AI handling ${contagem(p.comIa, 'conversation', 'conversations')}`);
  }
  if (p.compromissos !== null) {
    partes.push(
      p.compromissos === 0
        ? 'no events for the rest of the day'
        : `${contagem(p.compromissos, 'event', 'events')} for the rest of the day`,
    );
  }
  return `${juntar(partes)}.`;
}

/** A wait without a reply for longer than this does not count as "waiting": it is the same ruler as the Inbox. */
export const ESPERA_PARADA_MS = 7 * 24 * H_MS;

/** Waiting (only what can still be saved), how many passed 4 h and how many are idle. */
export function resumoEsperando(itens: Array<{ waitingMs: number }>): { total: number; acimaDe4h: number; paradas: number } {
  const vivas = itens.filter((i) => i.waitingMs <= ESPERA_PARADA_MS);
  return {
    total: vivas.length,
    acimaDe4h: vivas.filter((i) => i.waitingMs > QUATRO_HORAS).length,
    paradas: itens.length - vivas.length,
  };
}

export type EstadoColetor = 'conectado' | 'pareando' | 'desconectado';

/** Same reading as the rail connection dot. */
export function estadoDoColetor(s: { connection?: string; qr?: string | null } | null): EstadoColetor {
  if (s?.connection === 'open') return 'conectado';
  if (s?.qr || s?.connection === 'connecting' || s?.connection === 'qr') return 'pareando';
  return 'desconectado';
}

export { textoEntregasAnteriores } from './painel';

// ── Sinais ─────────────────────────────────────────────────────────────────

export type TomSinal = 'perigo' | 'atencao' | 'neutro';

export interface SinalDoDia {
  chave: string;
  slug: string;
  nome: string;
  /** Short, for the chip. */
  texto: string;
  /** What the signal asks for, spelled out. */
  explicacao: string;
  tom: TomSinal;
}

const ORDEM_TOM: Record<TomSinal, number> = { perigo: 0, atencao: 1, neutro: 2 };

function diasEntre(de: string, ate: string): number {
  return Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / DIA_MS);
}

function textoDoSinal(sinal: Sinal, contrato: Contrato, hoje: string): { texto: string; tom: TomSinal } {
  switch (sinal) {
    case 'encerrado-ativo':
      return { texto: contrato.estado === 'ativo' ? 'contract expired' : 'contract ended', tom: 'perigo' };
    case 'sem-contrato-ativo':
      return { texto: 'active, no contract', tom: 'atencao' };
    case 'pausado-ativo':
      return { texto: 'paused, but active', tom: 'atencao' };
    case 'sem-entrega-30d':
      return { texto: 'no delivery in 30 days', tom: 'atencao' };
    case 'acima-do-contrato':
      return { texto: 'over contract', tom: 'atencao' };
    case 'renovacao-30d': {
      const dias = contrato.fim ? diasEntre(hoje, contrato.fim) : null;
      const texto = dias === null ? 'renews soon' : dias <= 0 ? 'renews today' : dias === 1 ? 'renews tomorrow' : `renews in ${dias} days`;
      return { texto, tom: 'neutro' };
    }
  }
}

export interface OpcoesSinaisDoDia {
  sinaisIgnorados?: Record<string, string>;
  muted?: Record<string, boolean>;
}

function extrairOpcoesSinais(
  opcoes?: OpcoesSinaisDoDia | Record<string, string>,
): OpcoesSinaisDoDia {
  if (!opcoes) return {};
  if (
    ('sinaisIgnorados' in opcoes && typeof opcoes.sinaisIgnorados === 'object') ||
    ('muted' in opcoes && typeof opcoes.muted === 'object')
  ) {
    return opcoes as OpcoesSinaisDoDia;
  }
  return { sinaisIgnorados: opcoes as Record<string, string> };
}

function explicacaoEspera(e: { groupName: string; who?: string; preview?: string }): string {
  const previa = e.preview?.trim();
  if (!previa) {
    return 'client waiting for a reply for over 24 h: reply or mark as resolved in the inbox';
  }
  const quem = e.who?.trim();
  const texto = quem && quem !== e.groupName ? `${quem}: ${previa}` : previa;
  return texto.length > 140 ? `${texto.slice(0, 137)}…` : texto;
}

/**
 * Signals of the day: who has been without a reply for more than 24 h (from the inbox) and
 * the dashboard contract signals, in short text. The most serious first.
 */
export function sinaisDoDia(
  linhas: Array<Pick<LinhaDashboard, 'slug' | 'nome' | 'contrato' | 'sinais'>>,
  esperando: Array<{ slug: string; groupName: string; waitingMs: number; who?: string; preview?: string }>,
  agoraMs: number,
  opcoes?: OpcoesSinaisDoDia | Record<string, string>,
): SinalDoDia[] {
  const { sinaisIgnorados, muted } = extrairOpcoesSinais(opcoes);
  const hoje = diaBrt(agoraMs);
  const out: SinalDoDia[] = [];
  for (const e of esperando) {
    if (e.waitingMs <= DIA_MS || e.waitingMs > ESPERA_PARADA_MS) continue;
    if (muted?.[e.slug] === true) continue;
    const chave = `${e.slug}|espera`;
    if (Boolean(sinaisIgnorados?.[chave])) continue;
    const horas = Math.floor(e.waitingMs / H_MS);
    const texto = horas < 48 ? `no reply for ${horas} h` : `no reply for ${Math.floor(e.waitingMs / DIA_MS)} days`;
    const explicacao = explicacaoEspera(e);
    out.push({ chave, slug: e.slug, nome: e.groupName, texto, explicacao, tom: 'perigo' });
  }
  for (const l of linhas) {
    if (muted?.[l.slug] === true) continue;
    for (const s of l.sinais) {
      const chave = `${l.slug}|${s}`;
      if (Boolean(sinaisIgnorados?.[chave])) continue;
      out.push({ chave, slug: l.slug, nome: l.nome, explicacao: explicarSinal(s), ...textoDoSinal(s, l.contrato, hoje) });
    }
  }
  return out.map((s, i) => ({ s, i })).sort((a, b) => ORDEM_TOM[a.s.tom] - ORDEM_TOM[b.s.tom] || a.i - b.i).map(({ s }) => s);
}

// ── Contracts at the limit ─────────────────────────────────────────────────

export interface ContratoNoLimite {
  slug: string;
  nome: string;
  /** Client messages in 30 days (the same count as the "above contract" signal). */
  valor: number;
  /** Messages in 30 days that the plan allows. */
  limite: number;
}

/**
 * Usage of the active contracts that have a message limit, from the furthest above the limit
 * to the most comfortable (tie: whoever sent more). A contract with an expired end is no
 * longer active, the same reading as the dashboard totals.
 */
export function contratosNoLimite(
  linhas: Array<Pick<LinhaDashboard, 'slug' | 'nome' | 'contrato' | 'msgsCliente30d'>>,
  agoraMs: number,
): ContratoNoLimite[] {
  const hoje = diaBrt(agoraMs);
  const out: ContratoNoLimite[] = [];
  for (const l of linhas) {
    const c = l.contrato;
    if (c.estado !== 'ativo' || c.limiteMensagens === null || (c.fim !== null && c.fim < hoje)) continue;
    out.push({ slug: l.slug, nome: l.nome, valor: l.msgsCliente30d, limite: c.limiteMensagens });
  }
  return out.sort((x, y) => y.valor / y.limite - x.valor / x.limite || y.valor - x.valor || x.slug.localeCompare(y.slug));
}

// ── AI queue ───────────────────────────────────────────────────────────────

/** The piece of the collector ticket summary (`GET /entregas`) that the screen uses. */
export interface TicketResumo {
  ticket: string;
  slug: string;
  estado: string;
  enviados: number;
  total: number;
  entregarEm: string;
  iniciadoEm?: string | null;
}

export interface ResumoFila {
  total: number;
  entregando: number;
  agendados: number;
  /** When the next scheduled delivery starts. */
  proximaMs: number | null;
}

const vivo = (t: TicketResumo) => t.estado === 'agendado' || t.estado === 'entregando';

export function resumoDaFila(tickets: TicketResumo[]): ResumoFila {
  const vivos = tickets.filter(vivo);
  const agendados = vivos.filter((t) => t.estado === 'agendado');
  const proximas = agendados.map((t) => Date.parse(t.entregarEm)).filter((n) => !Number.isNaN(n));
  return {
    total: vivos.length,
    entregando: vivos.length - agendados.length,
    agendados: agendados.length,
    proximaMs: proximas.length ? Math.min(...proximas) : null,
  };
}

/** Delivering first (whoever started earlier on top), then scheduled by time. */
export function ordenarTickets<T extends TicketResumo>(tickets: T[]): T[] {
  const chave = (t: T) => Date.parse((t.estado === 'entregando' ? t.iniciadoEm : null) ?? t.entregarEm) || 0;
  return tickets
    .filter(vivo)
    .sort((a, b) => (a.estado === b.estado ? 0 : a.estado === 'entregando' ? -1 : 1) || chave(a) - chave(b));
}

/** Short text of the "Com a IA" cell; null is the queue out of reach. */
export function textoDaFila(r: ResumoFila | null): string {
  if (!r) return 'queue unavailable';
  if (r.entregando > 0) return `${r.entregando} delivering now`;
  if (r.proximaMs !== null) return `next at ${hhmm(minutosBrt(r.proximaMs))}`;
  return 'queue is empty';
}

/** Distinct tickets that the queue recorded as interrupted today (`.entregas.jsonl`). */
export function interrompidasHoje(linhas: Array<{ ts: string; ticket: string; estado: string }>, agoraMs: number): number {
  const hoje = diaBrt(agoraMs);
  const tickets = new Set<string>();
  for (const l of linhas) {
    const t = Date.parse(l.ts);
    if (l.estado === 'interrompido' && !Number.isNaN(t) && t <= agoraMs && diaBrt(t) === hoje) tickets.add(l.ticket);
  }
  return tickets.size;
}

// ── Agenda of the day ──────────────────────────────────────────────────────

export type EstadoItemAgenda = 'passado' | 'agora' | 'proximo' | 'normal';

export interface ItemAgenda {
  chave: string;
  titulo: string;
  cor: string;
  /** "09:00" or "dia todo". */
  quando: string;
  detalhe: string;
  estado: EstadoItemAgenda;
}

export interface AgendaDoDia {
  /** Day band in hours: 8 to 20, stretched to fit events outside it. */
  inicioH: number;
  fimH: number;
  marcas: number[];
  /** Position in % of the band. */
  blocos: Array<{ chave: string; cor: string; esquerda: number; largura: number; passado: boolean }>;
  /** Now line in % of the band; null outside it. */
  agora: number | null;
  itens: ItemAgenda[];
  /** Items that did not fit in the list. */
  restantes: number;
}

const LARGURA_MINIMA = 1.6;

function quantoFalta(min: number): string {
  if (min < 60) return `in ${Math.max(1, min)} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `in ${h} h ${m} min` : `in ${h} h`;
}

function detalheDoEvento(ev: Evento): string {
  if (ev.local?.trim()) return ev.local.trim();
  if (ev.meet) return 'Google Meet';
  const n = ev.convidados.length;
  return n === 0 ? 'just you' : `with ${contagem(n, 'guest', 'guests')}`;
}

interface Intervalo {
  ev: Evento;
  s: number;
  e: number;
}

/** Timed events that touch today, cut at midnight. */
function comHorarioDeHoje(eventos: Evento[], agoraMs: number): Intervalo[] {
  const ini = Date.parse(`${diaBrt(agoraMs)}T00:00:00-03:00`);
  const fim = ini + DIA_MS;
  return eventos
    .filter((ev) => !ev.diaInteiro)
    .map((ev) => ({ ev, s: Date.parse(ev.inicio), e: Date.parse(ev.fim) }))
    .filter((x) => x.s < fim && x.e > ini)
    .map((x) => ({ ev: x.ev, s: Math.max(x.s, ini), e: Math.min(x.e, fim) }))
    .sort((a, b) => a.s - b.s || a.e - b.e);
}

export function agendaDoDia(eventos: Evento[], agoraMs: number, maxItens = 4): AgendaDoDia {
  const hoje = diaBrt(agoraMs);
  const inicioDoDia = Date.parse(`${hoje}T00:00:00-03:00`);
  const doDia = comHorarioDeHoje(eventos, agoraMs);
  const minutos = (t: number) => (t - inicioDoDia) / MIN_MS;

  let inicioH = Math.max(0, Math.min(8, ...doDia.map((x) => Math.floor(minutos(x.s) / 60))));
  let fimH = Math.min(24, Math.max(20, ...doDia.map((x) => Math.ceil(minutos(x.e) / 60))));
  // The five marks are evenly distributed: the band closes at a multiple of 4 h.
  while ((fimH - inicioH) % 4 !== 0) {
    if (fimH < 24) fimH++;
    else inicioH--;
  }
  const faixaMin = (fimH - inicioH) * 60;
  const pct = (min: number) => ((min - inicioH * 60) / faixaMin) * 100;
  const agoraMin = minutos(agoraMs);

  const blocos = doDia.map((x) => ({
    chave: `${x.ev.agenda}|${x.ev.id}`,
    cor: x.ev.cor,
    esquerda: pct(minutos(x.s)),
    largura: Math.max(LARGURA_MINIMA, pct(minutos(x.e)) - pct(minutos(x.s))),
    passado: x.e <= agoraMs,
  }));

  const proximo = doDia.find((x) => x.s > agoraMs);
  const comHorario: ItemAgenda[] = doDia.map((x) => {
    const estado: EstadoItemAgenda =
      x.e <= agoraMs ? 'passado' : x.s <= agoraMs ? 'agora' : x === proximo ? 'proximo' : 'normal';
    const detalhe =
      estado === 'agora'
        ? `now, until ${hhmm(minutosBrt(x.e))}`
        : estado === 'proximo'
          ? quantoFalta(Math.round((x.s - agoraMs) / MIN_MS))
          : detalheDoEvento(x.ev);
    return { chave: `${x.ev.agenda}|${x.ev.id}`, titulo: x.ev.titulo, cor: x.ev.cor, quando: hhmm(minutosBrt(x.s)), detalhe, estado };
  });
  const diaTodo: ItemAgenda[] = eventos
    .filter((ev) => ev.diaInteiro && ev.inicio <= hoje && hoje < ev.fim)
    .map((ev) => ({ chave: `${ev.agenda}|${ev.id}`, titulo: ev.titulo, cor: ev.cor, quando: 'all day', detalhe: detalheDoEvento(ev), estado: 'normal' }));

  let itens = [...diaTodo, ...comHorario];
  const sobra = itens.length - maxItens;
  if (sobra > 0) {
    // With no room, the ones that have already passed go first (oldest first), then the end of the list.
    const passados = itens.filter((i) => i.estado === 'passado').slice(0, sobra);
    itens = itens.filter((i) => !passados.includes(i)).slice(0, maxItens);
  }

  return {
    inicioH,
    fimH,
    marcas: Array.from({ length: 5 }, (_, k) => inicioH + (k * (fimH - inicioH)) / 4),
    blocos,
    agora: agoraMin >= inicioH * 60 && agoraMin <= fimH * 60 ? pct(agoraMin) : null,
    itens,
    restantes: diaTodo.length + comHorario.length - itens.length,
  };
}

/** Timed appointments that have not finished yet today (the header sentence). */
export function compromissosRestantes(eventos: Evento[], agoraMs: number): number {
  return comHorarioDeHoje(eventos, agoraMs).filter((x) => x.e > agoraMs).length;
}
