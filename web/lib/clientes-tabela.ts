/**
 * Client table accounts: per-day activity, contract and date labels, filters,
 * sorting and totals. Pure, no `node:*`: the server builds the rows and the
 * browser filters and sorts with the same functions. Dates always in Brasília.
 */
import { hhmm, minutosBrt } from './agenda-semana';
import type { Contrato, EstadoContrato } from './contratos';
import { dataCurta } from './formatar-data';

const DIA_MS = 86_400_000;
const OFFSET_MS = 3 * 3_600_000;
/** Days of the activity column and of the contract usage window. */
export const DIAS_ATIVIDADE = 30;
/** A contract expiring within this number of days asks for renewal (same ruler as the panel). */
const DIAS_RENOVACAO = 30;
const SEMANA = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MESES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** What the table computations read from each client. */
export interface LinhaCliente {
  slug: string;
  nome: string;
  tipo: 'grupo' | 'dm';
  etiquetas: string[];
  aguardando: boolean;
  waitingMs: number;
  silenciado: boolean;
  ultimaTimestamp: string | null;
  /** Client messages in the last 30 days: what the contract limit measures. */
  msgsCliente30d: number;
  /** Client messages in 30 days that the contract allows; null = no limit. */
  limite: number | null;
  entregas30d: number;
  entregasTotal: number;
  contrato: Contrato;
}

/** Days since the epoch, counted at Brasília midnight. */
function diaNum(ms: number): number {
  return Math.floor((ms - OFFSET_MS) / DIA_MS);
}

/** Same count for a plain `YYYY-MM-DD` date. */
function diaNumDaData(data: string): number {
  return Math.floor(Date.parse(`${data}T00:00:00Z`) / DIA_MS);
}

/**
 * Messages per Brasília day over the last `dias` days, oldest first
 * (the last value is today). Future and invalid dates are dropped.
 */
export function atividadeDiaria(
  mensagens: ReadonlyArray<{ timestamp: string }>,
  agoraMs: number,
  dias = DIAS_ATIVIDADE,
): number[] {
  const out = new Array<number>(dias).fill(0);
  const hoje = diaNum(agoraMs);
  for (const m of mensagens) {
    const ts = Date.parse(m.timestamp);
    if (Number.isNaN(ts) || ts > agoraMs) continue;
    const atras = hoje - diaNum(ts);
    if (atras >= 0 && atras < dias) out[dias - 1 - atras] = (out[dias - 1 - atras] ?? 0) + 1;
  }
  return out;
}

/**
 * When the last message was, the way a list reads it: the time when it was today,
 * "yesterday", the weekday up to 6 days, then day and month (and the year, if another).
 */
export function rotuloUltimaMsg(iso: string | null, agoraMs: number): string {
  const ts = iso ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(ts)) return '—';
  const atras = diaNum(agoraMs) - diaNum(ts);
  if (atras <= 0) return hhmm(minutosBrt(ts));
  if (atras === 1) return 'yesterday';
  // The UTC fields of this Date are the Brasília date.
  const d = new Date(ts - OFFSET_MS);
  if (atras < 7) return SEMANA[d.getUTCDay()] ?? '—';
  const base = `${d.getUTCDate()} ${MESES[d.getUTCMonth()]}`;
  const anoAgora = new Date(agoraMs - OFFSET_MS).getUTCFullYear();
  return d.getUTCFullYear() === anoAgora ? base : `${base} ${d.getUTCFullYear()}`;
}

/** Plain `YYYY-MM-DD` short date: "30 out", with the year only when it is not the current one. */
export function diaEMes(data: string | null, agoraMs: number): string {
  if (!data || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return '—';
  const base = `${Number(data.slice(8, 10))} ${MESES[Number(data.slice(5, 7)) - 1] ?? ''}`;
  const anoAgora = new Date(agoraMs - OFFSET_MS).getUTCFullYear();
  return Number(data.slice(0, 4)) === anoAgora ? base : `${base} ${data.slice(0, 4)}`;
}

/** Days until the contract end (0 = due today, negative = already past); no end → null. */
export function diasAteFim(c: Contrato, agoraMs: number): number | null {
  return c.fim ? diaNumDaData(c.fim) - diaNum(agoraMs) : null;
}

/** Active and in time: the one that goes into the monthly sum. */
export function contratoValendo(c: Contrato, agoraMs: number): boolean {
  if (c.estado !== 'ativo') return false;
  const dias = diasAteFim(c, agoraMs);
  return dias === null || dias >= 0;
}

/** Active and ending within the next 30 days (today included). */
export function renovaEmBreve(c: Contrato, agoraMs: number): boolean {
  const dias = diasAteFim(c, agoraMs);
  return c.estado === 'ativo' && dias !== null && dias >= 0 && dias <= DIAS_RENOVACAO;
}

export type TomContrato = 'ok' | 'warn' | 'danger' | 'neutro' | 'mudo';

/** Contract state on a row: the dot color and the text ("Renews in 23 days"). */
export function rotuloDoContrato(c: Contrato, agoraMs: number): { tom: TomContrato; texto: string } {
  switch (c.estado) {
    case 'ativo': {
      const dias = diasAteFim(c, agoraMs);
      if (dias !== null && dias < 0) return { tom: 'danger', texto: `Expired ${dataCurta(c.fim)}` };
      if (dias !== null && dias <= DIAS_RENOVACAO) {
        const quando = dias === 0 ? 'today' : dias === 1 ? 'tomorrow' : `in ${dias} days`;
        return { tom: 'warn', texto: `Renews ${quando}` };
      }
      return { tom: 'ok', texto: 'Active' };
    }
    case 'pausado':
      return { tom: 'neutro', texto: 'Paused' };
    case 'encerrado':
      return { tom: 'neutro', texto: 'Ended' };
    default:
      return { tom: 'mudo', texto: 'No contract' };
  }
}

const REAIS_INTEIROS = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const REAIS_CENTAVOS = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** `1800` → `$1,800`; cents only when present. No value → null. */
export function formatarReais(v: number | null): string | null {
  if (v === null || !Number.isFinite(v)) return null;
  return `R$ ${(Number.isInteger(v) ? REAIS_INTEIROS : REAIS_CENTAVOS).format(v)}`;
}

/** Work client: has a contract or a delivery, is a group, or is a direct
 * conversation with an business tag. Only "Personal" is excluded. */
export function ehTrabalho(l: Pick<LinhaCliente, 'tipo' | 'etiquetas' | 'contrato' | 'entregasTotal'>): boolean {
  if (l.contrato.estado !== 'sem' || l.entregasTotal > 0) return true;
  const empresas = l.etiquetas.filter((e) => e !== 'Pessoal');
  if (l.etiquetas.includes('Pessoal') && empresas.length === 0) return false;
  return l.tipo === 'grupo' || empresas.length > 0;
}

export function acimaDoLimite(l: Pick<LinhaCliente, 'msgsCliente30d' | 'limite'>): boolean {
  return l.limite !== null && l.limite > 0 && l.msgsCliente30d > l.limite;
}

/** "renova" is the active contract ending within 30 days; the rest is the contract state. */
export type FiltroContrato = EstadoContrato | 'renova';

/** Quick bar filter, one at a time. */
export type Segmento = 'todos' | 'esperando' | 'grupos' | 'dms';

export interface FiltrosClientes {
  /** "work" hides personal chats and loose conversations. */
  contexto: 'trabalho' | 'tudo';
  busca: string;
  segmento: Segmento;
  etiqueta: string | null;
  contrato: FiltroContrato | null;
}

function semAcento(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').trim();
}

/** Waiting is who wants a reply and was not silenced: the same count as the footer. */
function esperando(l: LinhaCliente): boolean {
  return l.aguardando && !l.silenciado;
}

function noSegmento(l: LinhaCliente, s: Segmento): boolean {
  if (s === 'esperando') return esperando(l);
  if (s === 'grupos') return l.tipo === 'grupo';
  if (s === 'dms') return l.tipo === 'dm';
  return true;
}

/** Everything but the segment: the base for the selector counts. */
function passaNoResto(l: LinhaCliente, f: FiltrosClientes, q: string, agoraMs: number): boolean {
  if (f.contexto === 'trabalho' && !ehTrabalho(l)) return false;
  if (f.etiqueta && !l.etiquetas.includes(f.etiqueta)) return false;
  if (f.contrato === 'renova' ? !renovaEmBreve(l.contrato, agoraMs) : f.contrato && l.contrato.estado !== f.contrato) {
    return false;
  }
  return !q || semAcento(l.nome).includes(q);
}

export function filtrarLinhas<T extends LinhaCliente>(linhas: T[], f: FiltrosClientes, agoraMs: number): T[] {
  const q = semAcento(f.busca);
  return linhas.filter((l) => noSegmento(l, f.segmento) && passaNoResto(l, f, q, agoraMs));
}
/** How many fall in each segment with the rest of the filters as they are. */
export function contagemDosSegmentos(linhas: LinhaCliente[], f: FiltrosClientes, agoraMs: number): Record<Segmento, number> {
  const q = semAcento(f.busca);
  const out: Record<Segmento, number> = { todos: 0, esperando: 0, grupos: 0, dms: 0 };
  for (const l of linhas) {
    if (!passaNoResto(l, f, q, agoraMs)) continue;
    out.todos++;
    if (esperando(l)) out.esperando++;
    if (l.tipo === 'grupo') out.grupos++;
    else out.dms++;
  }
  return out;
}


/** "espera" is the server order: longest wait first, silenced last. */
export type ChaveOrdem = 'espera' | 'uso' | 'atividade' | 'entregas' | 'ultima' | 'nome' | 'contrato';

export interface Ordem {
  chave: ChaveOrdem;
  desc: boolean;
}

const NOMES = new Intl.Collator('pt-BR', { sensitivity: 'base' });

function valorDaOrdem(l: LinhaCliente, chave: ChaveOrdem): number | null {
  switch (chave) {
    case 'uso':
      return l.limite !== null && l.limite > 0 ? l.msgsCliente30d / l.limite : null;
    case 'atividade':
      return l.msgsCliente30d;
    case 'entregas':
      return l.entregas30d;
    case 'ultima': {
      const ts = l.ultimaTimestamp ? Date.parse(l.ultimaTimestamp) : Number.NaN;
      return Number.isNaN(ts) ? null : ts;
    }
    case 'contrato':
      return l.contrato.valorMensal;
    default:
      return null;
  }
}

/** Sorts without touching the original list; whoever has no value goes to the end in both directions. */
export function ordenarLinhas<T extends LinhaCliente>(linhas: T[], o: Ordem): T[] {
  if (o.chave === 'espera') return [...linhas];
  if (o.chave === 'nome') return [...linhas].sort((a, b) => (o.desc ? -1 : 1) * NOMES.compare(a.nome, b.nome));
  return [...linhas].sort((a, b) => {
    const va = valorDaOrdem(a, o.chave);
    const vb = valorDaOrdem(b, o.chave);
    if (va === null || vb === null) return va === vb ? 0 : va === null ? 1 : -1;
    return (o.desc ? vb - va : va - vb) || b.msgsCliente30d - a.msgsCliente30d;
  });
}

export interface TotaisTabela {
  clientes: number;
  /** Sum of monthly value of active, in-time contracts. */
  somaMensal: number;
  /** How many passed the contract message limit. */
  acima: number;
  entregas30d: number;
  /** Waiting for a reply, excluding silenced. */
  esperando: number;
}

export function totaisDaTabela(linhas: LinhaCliente[], agoraMs: number): TotaisTabela {
  let somaMensal = 0;
  let acima = 0;
  let entregas30d = 0;
  let aguardam = 0;
  for (const l of linhas) {
    if (contratoValendo(l.contrato, agoraMs)) somaMensal += l.contrato.valorMensal ?? 0;
    if (acimaDoLimite(l)) acima++;
    entregas30d += l.entregas30d;
    if (esperando(l)) aguardam++;
  }
  return { clientes: linhas.length, somaMensal, acima, entregas30d, esperando: aguardam };
}
