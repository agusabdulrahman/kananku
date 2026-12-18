import { diaBrt, minutosBrt } from './agenda-semana';
import { formatarEspera } from './aparencia';
import type { Origem } from './data';

/**
 * Computations for the Painel and for the Hoje status strip: volume received, first
 * reply (how long the client waited and who replied), most active clients,
 * the time of day clients write and deliveries per month. Pure: the messages already
 * arrive classified and the clock comes from the caller. Days and hours in Brasília.
 */

const MIN_MS = 60_000;
const H_MS = 60 * MIN_MS;
const DIA_MS = 24 * H_MS;
const OFFSET_MS = 3 * H_MS;

export type Periodo = 7 | 30 | 90;
export const PERIODOS: readonly Periodo[] = [7, 30, 90];

/** Period coming from the URL (`?periodo=7`); anything else is 30 days. */
export function periodoDe(bruto: unknown): Periodo {
  const v = Number(Array.isArray(bruto) ? bruto[0] : bruto);
  return (PERIODOS as readonly number[]).includes(v) ? (v as Periodo) : 30;
}

/**
 * Who wrote a message. The account itself is split by the origin recorded at
 * capture: phone or WhatsApp Web is the operator by hand; the panel stamps who
 * was logged in (the owner or someone on the team). The unstamped collector is only the AI
 * when the message went out in a queue delivery: before the stamp, the operator
 * reply through the panel came out the same. The rest (and what predates the origin
 * record) stays unrecorded.
 */
export type Autor = 'cliente' | 'celular' | 'painel' | 'equipe' | 'ia' | 'sem-registro';
export type QuemRespondeu = Exclude<Autor, 'cliente'>;

export interface MensagemParaClassificar {
  fromMe?: boolean;
  /** Role of the sender (contacts): the account itself, someone on the team or a client. */
  papel: 'me' | 'team' | 'client';
  origem?: Origem;
  ator?: 'painel' | 'ia';
  usuario?: string;
  /** The message went out in an AI queue delivery (see `janelasDaFila`). */
  daFila?: boolean;
}

export function autorDaMensagem(m: MensagemParaClassificar, dono: string | null): Autor {
  if (!m.fromMe) {
    if (m.papel === 'client') return 'cliente';
    return m.papel === 'team' ? 'equipe' : 'sem-registro';
  }
  if (m.ator === 'ia') return 'ia';
  if (m.ator === 'painel') return !m.usuario || m.usuario === dono ? 'painel' : 'equipe';
  if (m.origem === 'celular' || m.origem === 'web') return 'celular';
  if (m.origem === 'ia_meta') return 'ia';
  if (m.origem === 'coletor') return m.daFila ? 'ia' : 'sem-registro';
  return 'sem-registro';
}

/** One line of the queue deliveries record (`.entregas.jsonl`): the ticket in a transition. */
export interface TransicaoDaFila {
  ts: string;
  ticket: string;
  slug?: string;
  jid?: string;
  estado: string;
  iniciadoEm?: string | null;
  duracao_s?: number;
}

/** The message time comes from WhatsApp in seconds; the transition one, from the collector clock. */
const FOLGA_FILA_MS = 5_000;
/** A delivery with no final transition recorded counts for its planned duration plus this slack. */
const SOBRA_ENTREGA_ABERTA_MS = 120_000;
const FINAIS = new Set(['entregue', 'cancelado', 'interrompido']);

/**
 * Windows in which the AI queue was delivering in each conversation: from typing
 * (`iniciadoEm`) to the ticket last transition. Returns the test "did this message,
 * in this chat and at this instant, go out in a delivery?", by slug or jid.
 */
export function janelasDaFila(linhas: TransicaoDaFila[]): (slug: string, jid: string | undefined, ms: number) => boolean {
  const tickets = new Map<
    string,
    { slug?: string; jid?: string; inicio: number | null; ultimo: number; final: boolean; duracaoMs: number }
  >();
  for (const l of linhas) {
    const ts = Date.parse(l.ts);
    if (Number.isNaN(ts)) continue;
    const t = tickets.get(l.ticket) ?? { slug: l.slug, jid: l.jid, inicio: null, ultimo: ts, final: false, duracaoMs: 0 };
    const iniciado = l.iniciadoEm ? Date.parse(l.iniciadoEm) : Number.NaN;
    const comecou = Number.isNaN(iniciado) ? (l.estado === 'entregando' ? ts : null) : iniciado;
    if (comecou !== null) t.inicio = t.inicio === null ? comecou : Math.min(t.inicio, comecou);
    if (ts >= t.ultimo) {
      t.ultimo = ts;
      t.final = FINAIS.has(l.estado);
    }
    t.duracaoMs = Math.max(t.duracaoMs, (l.duracao_s ?? 0) * 1000);
    t.slug ??= l.slug;
    t.jid ??= l.jid;
    tickets.set(l.ticket, t);
  }
  const janelas = new Map<string, Array<[number, number]>>();
  const guardar = (chave: string, janela: [number, number]) => {
    const lista = janelas.get(chave);
    if (lista) lista.push(janela);
    else janelas.set(chave, [janela]);
  };
  for (const t of tickets.values()) {
    // A scheduled one that never started typing sent nothing.
    if (t.inicio === null) continue;
    const fim = t.final ? t.ultimo : t.ultimo + t.duracaoMs + SOBRA_ENTREGA_ABERTA_MS;
    const janela: [number, number] = [t.inicio - FOLGA_FILA_MS, fim + FOLGA_FILA_MS];
    if (t.slug) guardar(`s:${t.slug}`, janela);
    if (t.jid) guardar(`j:${t.jid}`, janela);
  }
  const dentro = (lista: Array<[number, number]> | undefined, ms: number) => !!lista?.some(([a, b]) => ms >= a && ms <= b);
  return (slug, jid, ms) => dentro(janelas.get(`s:${slug}`), ms) || (jid !== undefined && dentro(janelas.get(`j:${jid}`), ms));
}

export interface MsgAtendimento {
  ms: number;
  autor: Autor;
}

export interface ConversaPainel {
  slug: string;
  nome: string;
  avatarPath: string | null;
  /** In chronological order. */
  msgs: MsgAtendimento[];
}

export interface Resposta {
  /** When the reply went out. */
  ms: number;
  /** From the first client message still unanswered to the reply. */
  esperaMs: number;
  quem: QuemRespondeu;
}

/**
 * First replies of a conversation: the wait starts at the first client
 * message without a reply (the same ruler as the inbox) and ends at the first
 * message that is not theirs. Our message with no client waiting does not count, and a
 * wait still open does not count either.
 */
export function respostasDaConversa(msgs: MsgAtendimento[]): Resposta[] {
  const out: Resposta[] = [];
  let desde: number | null = null;
  for (const m of msgs) {
    if (m.autor === 'cliente') {
      if (desde === null) desde = m.ms;
    } else if (desde !== null) {
      out.push({ ms: m.ms, esperaMs: m.ms - desde, quem: m.autor });
      desde = null;
    }
  }
  return out;
}

export function mediana(valores: number[]): number | null {
  if (valores.length === 0) return null;
  const v = [...valores].sort((a, b) => a - b);
  const meio = Math.floor(v.length / 2);
  return v.length % 2 ? (v[meio] as number) : ((v[meio - 1] as number) + (v[meio] as number)) / 2;
}

/** Reply time as a number and unit ("18 min", "1h 05m"); under a minute, "<1 min". */
export function partesDoTempo(ms: number): { valor: string; unidade: string }[] {
  return ms < MIN_MS ? [{ valor: '<1', unidade: 'min' }] : formatarEspera(ms);
}

/** Variation as a fraction of the previous (0.2 = +20%); with no base, there is no variation. */
export function variacao(atual: number | null, anterior: number | null): number | null {
  if (atual === null || anterior === null || anterior === 0) return null;
  return (atual - anterior) / anterior;
}

/** Whole percentages that sum to 100: the remainder goes to the largest remainders. */
function percentuais(contagens: number[]): number[] {
  const total = contagens.reduce((s, n) => s + n, 0);
  if (total === 0) return contagens.map(() => 0);
  const brutos = contagens.map((n) => (n / total) * 100);
  const pct = brutos.map(Math.floor);
  let falta = 100 - pct.reduce((s, n) => s + n, 0);
  const ordem = brutos.map((b, i) => ({ i, resto: b - Math.floor(b) })).sort((a, b) => b.resto - a.resto || a.i - b.i);
  for (const { i } of ordem) {
    if (falta <= 0) break;
    pct[i] = (pct[i] as number) + 1;
    falta--;
  }
  return pct;
}

/** First-reply bands, on the wait ruler: green is fast, red went past 4 h. */
export const FAIXAS_RESPOSTA = [
  { id: 'ate5min', rotulo: 'up to 5 min', ateMs: 5 * MIN_MS },
  { id: 'ate30min', rotulo: '5 to 30 min', ateMs: 30 * MIN_MS },
  { id: 'ate2h', rotulo: '30 min to 2 h', ateMs: 2 * H_MS },
  { id: 'ate4h', rotulo: '2 to 4 h', ateMs: 4 * H_MS },
  { id: 'mais4h', rotulo: 'over 4 h', ateMs: Number.POSITIVE_INFINITY },
] as const;

export interface Faixa {
  id: (typeof FAIXAS_RESPOSTA)[number]['id'];
  rotulo: string;
  n: number;
  pct: number;
}

export function faixasDeResposta(esperasMs: number[]): Faixa[] {
  const n = FAIXAS_RESPOSTA.map(() => 0);
  for (const e of esperasMs) {
    const i = FAIXAS_RESPOSTA.findIndex((f) => e <= f.ateMs);
    n[i] = (n[i] as number) + 1;
  }
  const pct = percentuais(n);
  return FAIXAS_RESPOSTA.map((f, i) => ({ id: f.id, rotulo: f.rotulo, n: n[i] as number, pct: pct[i] as number }));
}

function somarDiasYmd(dia: string, n: number): string {
  return new Date(Date.parse(`${dia}T00:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);
}

/** The `n` days (Brasília) that end today, from oldest to newest. */
export function diasDoPeriodo(agoraMs: number, n: number): string[] {
  const hoje = diaBrt(agoraMs);
  return Array.from({ length: n }, (_, i) => somarDiasYmd(hoje, i - n + 1));
}

/** How many instants fall on each day (Brasília); whatever falls outside the days disappears. */
export function serieDiaria(instantes: number[], dias: string[]): number[] {
  const indice = new Map(dias.map((d, i) => [d, i]));
  const serie = dias.map(() => 0);
  for (const t of instantes) {
    const i = indice.get(diaBrt(t));
    if (i !== undefined) serie[i] = (serie[i] as number) + 1;
  }
  return serie;
}

const MESES_CURTOS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MESES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** `YYYY-MM` of the month `delta` months after `mes`. */
function somarMeses(mes: string, delta: number): string {
  const [a, m] = mes.split('-').map(Number) as [number, number];
  const total = a * 12 + (m - 1) + delta;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

function nomeDoMes(mes: string): string {
  return MESES[Number(mes.slice(5, 7)) - 1] ?? mes;
}

export interface EntregasPorMes {
  meses: Array<{ mes: string; rotulo: string; n: number }>;
  /**
   * Average of the closed months since the first with a recorded delivery: it is
   * the reference of the dashed line (the system keeps no delivery goal).
   */
  media: number | null;
  atual: number;
  anterior: number;
  nomeMes: string;
  nomeMesAnterior: string;
}

export function entregasPorMes(features: Array<{ em: string }>, agoraMs: number, quantos = 12): EntregasPorMes {
  const atual = diaBrt(agoraMs).slice(0, 7);
  const meses = Array.from({ length: quantos }, (_, i) => somarMeses(atual, i - quantos + 1));
  const n = new Map(meses.map((m) => [m, 0]));
  for (const f of features) {
    const t = Date.parse(f.em);
    if (Number.isNaN(t) || t > agoraMs) continue;
    const m = diaBrt(t).slice(0, 7);
    if (n.has(m)) n.set(m, (n.get(m) as number) + 1);
  }
  const fechados = meses.slice(0, -1);
  const primeiro = fechados.findIndex((m) => (n.get(m) as number) > 0);
  const base = primeiro < 0 ? [] : fechados.slice(primeiro);
  const anterior = somarMeses(atual, -1);
  return {
    meses: meses.map((m) => ({ mes: m, rotulo: MESES_CURTOS[Number(m.slice(5, 7)) - 1] as string, n: n.get(m) as number })),
    media: base.length ? base.reduce((s, m) => s + (n.get(m) as number), 0) / base.length : null,
    atual: n.get(atual) as number,
    anterior: n.get(anterior) ?? 0,
    nomeMes: nomeDoMes(atual),
    nomeMesAnterior: nomeDoMes(anterior),
  };
}

const ORDEM_QUEM: QuemRespondeu[] = ['celular', 'painel', 'equipe', 'ia', 'sem-registro'];
export const ROTULO_QUEM: Record<QuemRespondeu, string> = {
  celular: 'You, phone',
  painel: 'You, panel',
  equipe: 'Team',
  ia: 'AI',
  'sem-registro': 'Unrecorded',
};

export interface Painel {
  periodo: Periodo;
  geradoEm: string;
  /** Days of the period (Brasília), from oldest to newest. */
  dias: string[];
  recebidas: { total: number; anterior: number; variacao: number | null; serie: number[]; serieAnterior: number[] };
  primeiraResposta: {
    total: number;
    medianaMs: number | null;
    anteriorMs: number | null;
    variacao: number | null;
    /** Median of each day of the period; null on a day with no reply. */
    serieMediana: Array<number | null>;
  };
  faixas: Faixa[];
  quem: Array<{ id: QuemRespondeu; rotulo: string; n: number; pct: number }>;
  maisAtivos: Array<{ slug: string; nome: string; avatarPath: string | null; n: number }>;
  /** Client messages per weekday (Monday to Sunday) and hour. */
  calor: number[][];
  entregas: EntregasPorMes;
}

/** Instant at which day `ymd` starts in Brasília. */
function inicioDoDia(ymd: string): number {
  return Date.parse(`${ymd}T00:00:00Z`) + OFFSET_MS;
}

export function montarPainel(
  conversas: ConversaPainel[],
  features: Array<{ em: string }>,
  agoraMs: number,
  periodo: Periodo,
): Painel {
  const dias = diasDoPeriodo(agoraMs, periodo);
  const diasAntes = dias.map((d) => somarDiasYmd(d, -periodo));
  const inicio = inicioDoDia(dias[0] as string);
  const inicioAntes = inicioDoDia(diasAntes[0] as string);
  const noPeriodo = (t: number) => t >= inicio && t <= agoraMs;
  const noAnterior = (t: number) => t >= inicioAntes && t < inicio;

  const recebidasAgora: number[] = [];
  const recebidasAntes: number[] = [];
  const respostas: Resposta[] = [];
  const respostasAntes: Resposta[] = [];
  const porConversa: Painel['maisAtivos'] = [];
  const calor = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));

  for (const c of conversas) {
    let n = 0;
    for (const m of c.msgs) {
      if (m.autor !== 'cliente') continue;
      if (noPeriodo(m.ms)) {
        recebidasAgora.push(m.ms);
        n++;
        const diaSemana = (new Date(m.ms - OFFSET_MS).getUTCDay() + 6) % 7;
        const linha = calor[diaSemana] as number[];
        const hora = Math.floor(minutosBrt(m.ms) / 60);
        linha[hora] = (linha[hora] as number) + 1;
      } else if (noAnterior(m.ms)) {
        recebidasAntes.push(m.ms);
      }
    }
    if (n > 0) porConversa.push({ slug: c.slug, nome: c.nome, avatarPath: c.avatarPath, n });
    for (const r of respostasDaConversa(c.msgs)) {
      if (noPeriodo(r.ms)) respostas.push(r);
      else if (noAnterior(r.ms)) respostasAntes.push(r);
    }
  }

  const medianaMs = mediana(respostas.map((r) => r.esperaMs));
  const anteriorMs = mediana(respostasAntes.map((r) => r.esperaMs));
  const porDia = new Map<string, number[]>();
  for (const r of respostas) {
    const d = diaBrt(r.ms);
    const lista = porDia.get(d);
    if (lista) lista.push(r.esperaMs);
    else porDia.set(d, [r.esperaMs]);
  }

  const contagemQuem = new Map<QuemRespondeu, number>(ORDEM_QUEM.map((q) => [q, 0]));
  for (const r of respostas) contagemQuem.set(r.quem, (contagemQuem.get(r.quem) as number) + 1);
  // "Sem registro" only appears when it exists: day to day every reply has an origin.
  const ids = ORDEM_QUEM.filter((q) => q !== 'sem-registro' || (contagemQuem.get(q) as number) > 0);
  const pctQuem = percentuais(ids.map((q) => contagemQuem.get(q) as number));

  return {
    periodo,
    geradoEm: new Date(agoraMs).toISOString(),
    dias,
    recebidas: {
      total: recebidasAgora.length,
      anterior: recebidasAntes.length,
      variacao: variacao(recebidasAgora.length, recebidasAntes.length),
      serie: serieDiaria(recebidasAgora, dias),
      serieAnterior: serieDiaria(recebidasAntes, diasAntes),
    },
    primeiraResposta: {
      total: respostas.length,
      medianaMs,
      anteriorMs,
      variacao: variacao(medianaMs, anteriorMs),
      serieMediana: dias.map((d) => mediana(porDia.get(d) ?? [])),
    },
    faixas: faixasDeResposta(respostas.map((r) => r.esperaMs)),
    quem: ids.map((id, i) => ({ id, rotulo: ROTULO_QUEM[id], n: contagemQuem.get(id) as number, pct: pctQuem[i] as number })),
    maisAtivos: porConversa.sort((a, b) => b.n - a.n || a.slug.localeCompare(b.slug)).slice(0, 5),
    calor,
    entregas: entregasPorMes(features, agoraMs),
  };
}

/**
 * Conversations that enter the computations: left out is what the panel muted, what
 * only has the "Pessoal" tag and the account conversation with itself (summaries and
 * system notices, not support).
 */
export function conversaDeTrabalho(
  g: { slug: string; etiquetas?: string[] },
  silenciada: boolean,
  idsDaConta: ReadonlySet<string>,
): boolean {
  if (silenciada) return false;
  const etiquetas = g.etiquetas ?? [];
  if (etiquetas.includes('Pessoal') && etiquetas.every((e) => e === 'Pessoal')) return false;
  return !(g.slug.startsWith('dm-') && idsDaConta.has(g.slug.slice(3)));
}

export function textoEntregasAnteriores(anterior: number, nomeMesAnterior: string): string {
  return anterior === 0 ? `none in ${nomeMesAnterior}` : `${anterior} in ${nomeMesAnterior}`;
}

export type TomChip = 'ok' | 'atencao' | 'neutro';
export interface Rodape {
  chip: { texto: string; tom: TomChip } | null;
  texto: string;
}

function porcentagem(fracao: number): string {
  const p = Math.round(fracao * 100);
  return p > 0 ? `+${p}%` : p < 0 ? `−${-p}%` : '0%';
}

/**
 * The bottom line of each indicator: the variation in a chip and what it compares.
 * More messages and more deliveries go green; for first reply, green is going down.
 */
export function rodapesDosIndicadores(p: Painel): { recebidas: Rodape; resposta: Rodape; entregas: Rodape } {
  const dias = `previous ${p.periodo} days`;
  const vr = p.recebidas.variacao;
  const recebidas: Rodape =
    vr === null
      ? { chip: null, texto: p.recebidas.anterior === 0 ? `none in the ${dias}` : `vs. ${dias}` }
      : { chip: { texto: porcentagem(vr), tom: Math.round(vr * 100) > 0 ? 'ok' : 'neutro' }, texto: `vs. ${dias}` };

  const vp = p.primeiraResposta.variacao;
  let resposta: Rodape;
  if (vp === null) {
    resposta = { chip: null, texto: p.primeiraResposta.medianaMs === null ? 'no replies in the period' : `no replies in the ${dias}` };
  } else {
    const pct = Math.round(vp * 100);
    resposta = {
      chip: { texto: porcentagem(vp), tom: pct < 0 ? 'ok' : pct > 0 ? 'atencao' : 'neutro' },
      texto: pct < 0 ? 'faster than before' : pct > 0 ? 'slower than before' : `same as the ${dias}`,
    };
  }

  const { atual, anterior, nomeMesAnterior } = p.entregas;
  const delta = atual - anterior;
  const entregas: Rodape = {
    chip:
      atual === 0 && anterior === 0
        ? null
        : { texto: delta > 0 ? `+${delta}` : delta < 0 ? `−${-delta}` : '0', tom: delta > 0 ? 'ok' : 'neutro' },
    texto: textoEntregasAnteriores(anterior, nomeMesAnterior),
  };
  return { recebidas, resposta, entregas };
}

/** Today for the status strip and the AI: first reply and what the AI sent. */
export function resumoDeHoje(
  conversas: ConversaPainel[],
  agoraMs: number,
): { medianaMs: number | null; respostas: number; iaEnviadas: number } {
  const hoje = diaBrt(agoraMs);
  const deHoje = (t: number) => t <= agoraMs && diaBrt(t) === hoje;
  const esperas: number[] = [];
  let iaEnviadas = 0;
  for (const c of conversas) {
    for (const m of c.msgs) if (m.autor === 'ia' && deHoje(m.ms)) iaEnviadas++;
    for (const r of respostasDaConversa(c.msgs)) if (deHoje(r.ms)) esperas.push(r.esperaMs);
  }
  return { medianaMs: mediana(esperas), respostas: esperas.length, iaEnviadas };
}
