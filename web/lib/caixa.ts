/**
 * Inbox computations (queue, conversation and client panel). Pure, no `node:*`:
 * they serve the server, the client and the tests. Dates always in the Brasília timezone,
 * so the server HTML matches the browser one.
 */
import type { Contrato } from './contratos';
import type { Sinal } from './dashboard';

const FUSO = 'America/Sao_Paulo';
const MESES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MESES_LONGOS = [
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
const DIA_MS = 24 * 60 * 60_000;

// ── Fila ──────────────────────────────────────────────────────────────────

export type VistaFila = 'esperando' | 'ia' | 'todas';

/** Who is waiting for a reply: the serializable slice of the inbox item. */
export interface EsperaFila {
  slug: string;
  nome: string;
  motivo: 'client-waiting' | 'mentioned';
  /** Who wrote the message that opened the wait. */
  de: string;
  previa: string;
  /** ISO of the start of the wait. */
  desde: string;
}

/** A conversation from the full list: the serializable slice of the chat summary. */
export interface ConversaFila {
  slug: string;
  nome: string;
  avatarPath: string | null;
  /** "Who: text" of the last message. */
  previa: string | null;
  ultimaEm: string | null;
  naoLidas: number;
  fixada: boolean;
  silenciada: boolean;
  arquivada: boolean;
  etiquetas: string[];
}

/** Live delivery of the humanized send queue (scheduled or going out). */
export interface EntregaViva {
  ticket: string;
  slug: string;
  estado: string;
  enviados: number;
  total: number;
  /** ISO of when typing starts. */
  entregarEm: string;
}

/** Question that triage prepared and that awaits the operator "ok N". */
export interface AguardandoOk {
  slug: string;
  n: number;
  texto: string;
  /** ISO of when the triage pass recorded the question. */
  desde: string;
}

/** What the queue receives from the server (on mount and on every update). */
export interface DadosFila {
  esperando: EsperaFila[];
  conversas: ConversaFila[];
  entregas: EntregaViva[];
  aguardandoOk: AguardandoOk[];
  /** Server clock: the first paint uses it, with no hydration mismatch. */
  geradoEm: number;
}

export type EstadoIa =
  | { tipo: 'entregando'; atual: number; total: number; enviados: number }
  | { tipo: 'agendado'; hora: string }
  | { tipo: 'ok'; n: number };

export interface LinhaFila {
  slug: string;
  nome: string;
  tipo: 'grupo' | 'dm';
  avatarPath: string | null;
  /** The first tag of the chat (the row shows only one). */
  etiqueta: string | null;
  mencao: boolean;
  /** ISO of the start of the wait; the ring is computed with the clock of whoever displays it. */
  esperaDesde: string | null;
  ia: EstadoIa | null;
  /** On the Waiting row: number of the triage question still awaiting the "ok N". */
  aguardaOk: number | null;
  previa: { de: string | null; texto: string } | null;
  naoLidas: number;
  silenciada: boolean;
  ultimaEm: string | null;
}

export type IdSecao = 'esperando' | 'paradas' | 'ia' | 'fixadas' | 'conversas' | 'arquivadas';

export interface SecaoFila {
  id: IdSecao;
  titulo: string;
  linhas: LinhaFila[];
  /** How many conversations the section has, even collapsed. */
  total: number;
  /** Archived and idle: closed until opened or filtered. */
  recolhida?: boolean;
}

export interface Fila {
  secoes: SecaoFila[];
  /** Totals of the views, without a filter (they go in the selector). */
  contagens: { esperando: number; ia: number };
  /** Waiting for you plus with the AI. */
  abertas: number;
  /** Slugs of the visible rows, in screen order (J/K move through it). */
  ordem: string[];
}

/** A triage question older than this no longer keeps the conversation in the AI section. */
export const OK_VALIDO_MS = 7 * DIA_MS;
/** A wait without a reply for longer than this leaves the top of Waiting: it goes to "Paradas", collapsed. */
export const ESPERA_PARADA_MS = 7 * DIA_MS;

const TITULO: Record<IdSecao, string> = {
  esperando: 'Waiting for you',
  paradas: 'Stalled for over 7 days',
  ia: 'With the AI',
  fixadas: 'Pinned',
  conversas: 'Conversations',
  arquivadas: 'Archived',
};

export function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('pt-BR')
    .trim();
}

/** Media in the preview comes as "[áudio]": shows only "áudio". */
function semColchetes(texto: string): string {
  return texto.replace(/^\[([^\]]+)\]$/, '$1');
}

/** "Fulano: texto" (the conversation list preview) → who and what. */
export function dividirPrevia(previa: string | null | undefined): { de: string | null; texto: string } | null {
  if (!previa) return null;
  const i = previa.indexOf(': ');
  const de = i > 0 ? previa.slice(0, i) : null;
  const resto = i > 0 ? previa.slice(i + 2) : previa;
  return { de, texto: semColchetes(resto) };
}

export function rotuloEstadoIa(ia: EstadoIa): string {
  if (ia.tipo === 'entregando') return `delivering ${ia.atual}/${ia.total}`;
  if (ia.tipo === 'agendado') return `scheduled ${ia.hora}`;
  return 'awaiting your OK';
}

function estadoDaEntrega(e: EntregaViva): EstadoIa | null {
  if (e.estado === 'entregando') {
    const total = Math.max(1, e.total);
    return { tipo: 'entregando', atual: Math.min(total, e.enviados + 1), total, enviados: e.enviados };
  }
  if (e.estado === 'agendado') return { tipo: 'agendado', hora: horaCurta(e.entregarEm) };
  return null;
}

const ORDEM_IA: Record<EstadoIa['tipo'], number> = { entregando: 0, ok: 1, agendado: 2 };

export function montarFila(
  entrada: { esperando: EsperaFila[]; conversas: ConversaFila[]; entregas: EntregaViva[]; aguardandoOk: AguardandoOk[] },
  opts: { vista: VistaFila; filtro?: string; arquivadasAbertas?: boolean; paradasAbertas?: boolean; agoraMs?: number },
): Fila {
  const porSlug = new Map(entrada.conversas.map((c) => [c.slug, c]));

  const base = (slug: string, nomeReserva?: string): LinhaFila => {
    const c = porSlug.get(slug);
    return {
      slug,
      nome: c?.nome ?? nomeReserva ?? slug,
      tipo: slug.startsWith('dm-') ? 'dm' : 'grupo',
      avatarPath: c?.avatarPath ?? null,
      etiqueta: c?.etiquetas[0] ?? null,
      mencao: false,
      esperaDesde: null,
      ia: null,
      aguardaOk: null,
      previa: dividirPrevia(c?.previa),
      naoLidas: c?.naoLidas ?? 0,
      silenciada: c?.silenciada ?? false,
      ultimaEm: c?.ultimaEm ?? null,
    };
  };

  // Triage question still awaiting the "ok N" (the newest per chat, within validity).
  const okPorSlug = new Map<string, AguardandoOk>();
  for (const ok of entrada.aguardandoOk) {
    if (opts.agoraMs !== undefined && opts.agoraMs - Date.parse(ok.desde) > OK_VALIDO_MS) continue;
    const atual = okPorSlug.get(ok.slug);
    if (!atual || ok.desde > atual.desde) okPorSlug.set(ok.slug, ok);
  }
  const esperaPorSlug = new Map(entrada.esperando.map((e) => [e.slug, e]));

  // With the AI: a delivery going out or scheduled, or a question awaiting the OK. A question older than
  // the wait fell behind (the client wrote afterwards): the conversation is not with the AI.
  const ia = new Map<string, LinhaFila>();
  for (const e of entrada.entregas) {
    const estado = estadoDaEntrega(e);
    if (!estado || ia.has(e.slug)) continue;
    ia.set(e.slug, { ...base(e.slug), ia: estado });
  }
  for (const ok of okPorSlug.values()) {
    const espera = esperaPorSlug.get(ok.slug);
    if (ia.has(ok.slug) || (espera && ok.desde < espera.desde)) continue;
    ia.set(ok.slug, { ...base(ok.slug), ia: { tipo: 'ok', n: ok.n }, previa: { de: 'IA', texto: ok.texto } });
  }
  const linhasIa = [...ia.values()].sort((a, b) => {
    const da = a.ia as EstadoIa;
    const db = b.ia as EstadoIa;
    if (ORDEM_IA[da.tipo] !== ORDEM_IA[db.tipo]) return ORDEM_IA[da.tipo] - ORDEM_IA[db.tipo];
    if (da.tipo === 'agendado' && db.tipo === 'agendado') return da.hora.localeCompare(db.hora);
    return 0;
  });

  // Waiting for you: only a live delivery (the reply is already going out) takes the conversation off here. With
  // a pending triage question, the row stays and gets the OK mark. Oldest first, but
  // only what can still be saved: a wait of more than 7 days goes to "Paradas", collapsed at the end.
  const comEntrega = new Set(entrada.entregas.filter((e) => estadoDaEntrega(e)).map((e) => e.slug));
  const esperaViva = entrada.esperando.filter((e) => !comEntrega.has(e.slug));
  const parada = (e: EsperaFila) => opts.agoraMs !== undefined && opts.agoraMs - Date.parse(e.desde) > ESPERA_PARADA_MS;
  const linhaDaEspera = (e: EsperaFila): LinhaFila => ({
    ...base(e.slug, e.nome),
    mencao: e.motivo === 'mentioned',
    esperaDesde: e.desde,
    aguardaOk: okPorSlug.get(e.slug)?.n ?? null,
    previa: { de: e.de, texto: semColchetes(e.previa) },
  });
  const linhasEspera = esperaViva
    .filter((e) => !parada(e))
    .sort((a, b) => a.desde.localeCompare(b.desde))
    .map(linhaDaEspera);
  const linhasParadas = esperaViva
    .filter(parada)
    .sort((a, b) => b.desde.localeCompare(a.desde))
    .map(linhaDaEspera);
  const slugsEspera = new Set(linhasEspera.map((l) => l.slug));

  const q = normalizar(opts.filtro ?? '');
  const casa = (l: LinhaFila) =>
    !q || normalizar(l.nome).includes(q) || (porSlug.get(l.slug)?.etiquetas ?? []).some((et) => normalizar(et).includes(q));

  const secoes: SecaoFila[] = [];
  const secao = (id: IdSecao, linhas: LinhaFila[]) => {
    const visiveis = linhas.filter(casa);
    secoes.push({ id, titulo: TITULO[id], linhas: visiveis, total: visiveis.length });
  };
  /** Section that stays closed until opened or filtered; with no conversation at all, it does not even appear. */
  const recolhivel = (id: IdSecao, linhas: LinhaFila[], aberta: boolean | undefined) => {
    const visiveis = linhas.filter(casa);
    if (visiveis.length === 0) return;
    const recolhida = !q && !aberta;
    secoes.push({ id, titulo: TITULO[id], linhas: recolhida ? [] : visiveis, total: visiveis.length, recolhida });
  };

  if (opts.vista === 'esperando') {
    secao('esperando', linhasEspera);
    recolhivel('paradas', linhasParadas, opts.paradasAbertas);
  } else if (opts.vista === 'ia') secao('ia', linhasIa);
  else {
    // All: the WhatsApp list, by last message, with the wait (up to idle) and the AI on the
    // row itself. Pinned on top; archived collapsed at the end.
    const esperaPorSlugViva = new Map(esperaViva.map((e) => [e.slug, e]));
    const completa = (slug: string, nomeReserva?: string): LinhaFila => {
      const linha = base(slug, nomeReserva);
      const e = esperaPorSlugViva.get(slug);
      const doIa = ia.get(slug);
      return {
        ...linha,
        ...(e ? { mencao: e.motivo === 'mentioned', esperaDesde: e.desde, aguardaOk: okPorSlug.get(slug)?.n ?? null } : {}),
        ...(doIa ? { ia: doIa.ia } : {}),
      };
    };
    const recente = (a: LinhaFila, b: LinhaFila) => (b.ultimaEm ?? '').localeCompare(a.ultimaEm ?? '');
    const naLista = new Set(entrada.conversas.map((c) => c.slug));
    const foraDaLista = [...new Set([...esperaViva.map((e) => e.slug), ...ia.keys()])]
      .filter((slug) => !naLista.has(slug))
    // A conversation that was not in the list (rare): enters the timeline by the wait.
      .map((slug) => {
        const e = esperaPorSlugViva.get(slug);
        return { ...completa(slug, e?.nome), ultimaEm: e?.desde ?? null };
      });
    const ativas = entrada.conversas.filter((c) => !c.arquivada);
    secao('fixadas', ativas.filter((c) => c.fixada).map((c) => completa(c.slug)).sort(recente));
    secao('conversas', [...ativas.filter((c) => !c.fixada).map((c) => completa(c.slug)), ...foraDaLista].sort(recente));
    recolhivel('arquivadas', entrada.conversas.filter((c) => c.arquivada).map((c) => completa(c.slug)).sort(recente), opts.arquivadasAbertas);
    // A section with no conversation (or no filter result) disappears.
    for (let i = secoes.length - 1; i >= 0; i--) {
      const s = secoes[i] as SecaoFila;
      if (s.total === 0) secoes.splice(i, 1);
    }
  }

  return {
    secoes,
    contagens: { esperando: linhasEspera.length, ia: linhasIa.length },
    abertas: new Set([...slugsEspera, ...linhasIa.map((l) => l.slug)]).size,
    ordem: secoes.flatMap((s) => s.linhas.map((l) => l.slug)),
  };
}

// ── Conversa ──────────────────────────────────────────────────────────────

export type Identidade = 'celular' | 'web' | 'painel' | 'equipe' | 'ia' | 'meta' | 'voce';

export interface Autoria {
  id: Identidade;
  quem: string;
  via: string | null;
}

/**
 * Who wrote a message from the account itself. `ator: painel` is a send through the
 * panel (the operator, when the login is theirs, or someone on the team); the origin
 * says whether it came from the phone, WhatsApp Web or Meta AI. What the collector
 * sent is only the AI when the message is tied to a queue delivery
 * (`daEntrega`): without that it may be an old send from the panel or the API, and it stays
 * neutral, like "Você".
 */
export function autoria(
  m: { fromMe?: boolean; origem?: string; ator?: string; usuario?: string },
  donoLogin: string | null,
  daEntrega = false,
): Autoria | null {
  if (!m.fromMe) return null;
  if (m.ator === 'painel') {
    const dono = !m.usuario || (donoLogin !== null && m.usuario === donoLogin);
    return dono ? { id: 'painel', quem: 'You', via: 'via the panel' } : { id: 'equipe', quem: m.usuario as string, via: 'via the panel' };
  }
  // The panel's AI auto-send stamps its own messages: always the AI, no queue lookup needed.
  if (m.ator === 'ia') return { id: 'ia', quem: 'AI', via: 'auto-send' };
  if (m.origem === 'celular') return { id: 'celular', quem: 'You', via: 'via the phone' };
  if (m.origem === 'web') return { id: 'web', quem: 'You', via: 'via WhatsApp Web' };
  if (m.origem === 'ia_meta') return { id: 'meta', quem: 'Meta AI', via: 'on behalf of the account' };
  if (m.origem === 'coletor' && daEntrega) return { id: 'ia', quem: 'AI', via: 'via the agent' };
  return { id: 'voce', quem: 'You', via: null };
}

const SEQUENCIA_MS = 5 * 60_000;

type Encadeavel = { sender: string; timestamp: string; type: string; fromMe?: boolean; origem?: string; ator?: string; usuario?: string };

function chaveAutor(m: Encadeavel, donoLogin: string | null): string {
  const a = autoria(m, donoLogin);
  return a ? `eu:${a.id}:${a.quem}` : `de:${m.sender}`;
}

/** Does message `b` continue the block of `a` (same author, same day, under 5 min)? */
export function continuaSequencia(a: Encadeavel | undefined, b: Encadeavel, donoLogin: string | null): boolean {
  if (!a || a.type === 'call' || b.type === 'call') return false;
  if (chaveDia(a.timestamp) !== chaveDia(b.timestamp)) return false;
  const dt = Date.parse(b.timestamp) - Date.parse(a.timestamp);
  if (!(dt >= 0 && dt < SEQUENCIA_MS)) return false;
  return chaveAutor(a, donoLogin) === chaveAutor(b, donoLogin);
}

export function agruparReacoes(
  reacoes: Array<{ emoji: string; by: string; fromMe: boolean }>,
): Array<{ emoji: string; n: number; quem: string[] }> {
  const porEmoji = new Map<string, { emoji: string; n: number; quem: string[] }>();
  for (const r of reacoes) {
    const g = porEmoji.get(r.emoji) ?? { emoji: r.emoji, n: 0, quem: [] };
    g.n += 1;
    g.quem.push(r.fromMe ? 'você' : r.by);
    porEmoji.set(r.emoji, g);
  }
  return [...porEmoji.values()];
}

/** Transition of a humanized send queue delivery (one line of the deliveries record). */
export interface EventoEntrega {
  ts: string;
  ticket: string;
  slug: string;
  estado: string;
  motivo: string | null;
  enviados: number;
  total: number;
  iniciadoEm: string | null;
}

export interface BalaoDaIa {
  ticket: string;
  n: number;
  total: number;
}

export interface AvisoEntrega {
  ts: string;
  ticket: string;
  texto: string;
}

const TERMINAIS = new Set(['entregue', 'interrompido', 'cancelado']);
/** Slack between the collector clock and the time WhatsApp gives the message. */
const FOLGA_ANTES_MS = 5_000;
const FOLGA_DEPOIS_MS = 10_000;

function oQueNaoSaiu(enviados: number, total: number): string {
  if (enviados === 0) return total === 1 ? 'Nothing was sent.' : `None of the ${total} bubbles were sent.`;
  const resto = total - enviados;
  return resto === 1 ? 'The other one was not sent.' : `The other ${resto} were not sent.`;
}

function textoDoAviso(e: EventoEntrega): string | null {
  const resto = e.total - e.enviados;
  if (resto <= 0) return null;
  const antes = `before bubble ${e.enviados + 1}`;
  if (e.estado === 'cancelado') {
    if (e.motivo === 'substituido') {
      return e.enviados > 0 ? `AI reply replaced by another ${antes}. ${oQueNaoSaiu(e.enviados, e.total)}` : null;
    }
    return `Delivery cancelled ${antes}. ${oQueNaoSaiu(e.enviados, e.total)}`;
  }
  if (e.estado !== 'interrompido') return null;
  if (e.motivo === 'mensagem_nova') return `Delivery interrupted: a new message arrived ${antes}. ${oQueNaoSaiu(e.enviados, e.total)}`;
  if (e.motivo === 'operador_respondeu') return `Delivery interrupted: you replied ${antes}. ${oQueNaoSaiu(e.enviados, e.total)}`;
  return `Delivery interrupted ${antes}. ${oQueNaoSaiu(e.enviados, e.total)}`;
}

/**
 * Links the AI messages (origin from the collector itself, outside the panel) to the
 * queue deliveries: each bubble gets "n of total" by order within the window
 * of the delivery, and an interrupted or cancelled delivery becomes a notice in the conversation.
 */
export function ligarEntregas(
  mensagens: Array<{ id: string; timestamp: string; fromMe?: boolean; origem?: string; ator?: string }>,
  eventos: EventoEntrega[],
  agoraMs: number,
): { baloes: Record<string, BalaoDaIa>; avisos: AvisoEntrega[] } {
  const daIa = mensagens
    .filter((m) => m.fromMe && m.origem === 'coletor' && !m.ator)
    .map((m) => ({ id: m.id, t: Date.parse(m.timestamp) }))
    .filter((m) => Number.isFinite(m.t))
    .sort((a, b) => a.t - b.t);

  const porTicket = new Map<string, EventoEntrega[]>();
  for (const e of eventos) porTicket.set(e.ticket, [...(porTicket.get(e.ticket) ?? []), e]);

  const baloes: Record<string, BalaoDaIa> = {};
  const avisos: AvisoEntrega[] = [];
  const usados = new Set<string>();
  for (const [ticket, lista] of porTicket) {
    const ordem = [...lista].sort((a, b) => a.ts.localeCompare(b.ts));
    const fim = ordem.find((e) => TERMINAIS.has(e.estado));
    const ultimo = fim ?? ordem.at(-1);
    if (!ultimo) continue;
    if (fim) {
      const texto = textoDoAviso(fim);
      if (texto) avisos.push({ ts: fim.ts, ticket, texto });
    }
    const iniciado = ordem.find((e) => e.iniciadoEm)?.iniciadoEm ?? ordem.find((e) => e.estado === 'entregando')?.ts;
    if (!iniciado) continue;
    const de = Date.parse(iniciado) - FOLGA_ANTES_MS;
    const ate = fim ? Date.parse(fim.ts) + FOLGA_DEPOIS_MS : agoraMs;
    const limite = fim ? fim.enviados : Number.POSITIVE_INFINITY;
    const dentro = daIa.filter((m) => !usados.has(m.id) && m.t >= de && m.t <= ate).slice(0, limite);
    dentro.forEach((m, i) => {
      usados.add(m.id);
      baloes[m.id] = { ticket, n: i + 1, total: Math.max(ultimo.total, dentro.length) };
    });
  }
  avisos.sort((a, b) => a.ts.localeCompare(b.ts));
  return { baloes, avisos };
}

/** Label of a block of consecutive bubbles from the same delivery: "1 de 3 balões" or "1–3 de 3 balões". */
export function rotuloDosBaloes(bloco: BalaoDaIa[]): string {
  const primeiro = bloco[0];
  const ultimo = bloco.at(-1);
  if (!primeiro || !ultimo) return '';
  if (primeiro.total === 1) return '1 bubble';
  const faixa = bloco.length === 1 ? String(primeiro.n) : `${primeiro.n}–${ultimo.n}`;
  return `${faixa} of ${primeiro.total} bubbles`;
}

/**
 * Blocks of the timeline: who continues the previous message block (without
 * name or avatar) and, at the start of each AI block, the delivery label. A
 * notice in the middle breaks the block; a bubble from another delivery opens a new block.
 */
export function blocosDaConversa(
  itens: Array<{ tipo: 'msg'; m: Encadeavel & { id: string } } | { tipo: 'aviso' }>,
  baloes: Record<string, BalaoDaIa>,
  donoLogin: string | null,
): { continua: Set<string>; rotulos: Record<string, { texto: string; ticket: string }> } {
  const continua = new Set<string>();
  const rotulos: Record<string, { texto: string; ticket: string }> = {};
  let bloco: { id: string; baloes: BalaoDaIa[] } | null = null;
  const fechar = () => {
    const primeiro = bloco?.baloes[0];
    if (bloco && primeiro) rotulos[bloco.id] = { texto: rotuloDosBaloes(bloco.baloes), ticket: primeiro.ticket };
  };
  itens.forEach((item, i) => {
    if (item.tipo !== 'msg') {
      fechar();
      bloco = null;
      return;
    }
    const anterior = itens[i - 1];
    const prev = anterior?.tipo === 'msg' ? anterior.m : undefined;
    const b = baloes[item.m.id];
    const atual = bloco as { id: string; baloes: BalaoDaIa[] } | null;
    const segue = continuaSequencia(prev, item.m, donoLogin);
    if (segue && atual && (b ? atual.baloes[0]?.ticket === b.ticket : atual.baloes.length === 0)) {
      continua.add(item.m.id);
      if (b) atual.baloes.push(b);
      return;
    }
    fechar();
    bloco = { id: item.m.id, baloes: b ? [b] : [] };
  });
  fechar();
  return { continua, rotulos };
}

/** Jid to reply to: the one from the last message that has one (the synthetic call comes without). */
export function ultimoGroupJid(mensagens: Array<{ groupJid?: string | null }>): string | null {
  for (let i = mensagens.length - 1; i >= 0; i--) {
    const jid = mensagens[i]?.groupJid;
    if (jid) return jid;
  }
  return null;
}

// ── Client panel ─────────────────────────────────────────────────────────

export interface Pessoa {
  id: string;
  nome: string;
  papel: 'me' | 'team' | 'client';
  mensagens: number;
  ultimaEm: string;
}

/** Who wrote in the conversation (besides the account itself), most active first. */
export function pessoasDaConversa(
  registros: Array<{ sender: string; senderName: string; timestamp: string; fromMe?: boolean }>,
  opts: { papel: (id: string) => Pessoa['papel']; nome: (senderName: string, id: string) => string },
): Pessoa[] {
  const porId = new Map<string, Pessoa>();
  for (const r of registros) {
    if (r.fromMe) continue;
    const id = (r.sender.split('@')[0] ?? '').split(':')[0] ?? '';
    if (!id) continue;
    const p = porId.get(id);
    if (p) {
      p.mensagens += 1;
      if (r.timestamp > p.ultimaEm) p.ultimaEm = r.timestamp;
    } else {
      porId.set(id, { id, nome: opts.nome(r.senderName, id), papel: opts.papel(id), mensagens: 1, ultimaEm: r.timestamp });
    }
  }
  return [...porId.values()]
    .filter((p) => p.papel !== 'me')
    .sort((a, b) => b.mensagens - a.mensagens || a.nome.localeCompare(b.nome, 'pt-BR'));
}

const TIPOS_MIDIA = new Set(['image', 'video', 'gif', 'sticker', 'audio', 'document']);

export interface MidiaResumo {
  id: string;
  tipo: string;
  mediaPath: string;
  timestamp: string;
}

export function midiaDaConversa(
  registros: Array<{ id: string; type: string; mediaPath: string | null; timestamp: string }>,
  limite = 9,
): { total: number; recentes: MidiaResumo[] } {
  const midias = registros.filter((r) => TIPOS_MIDIA.has(r.type) && r.mediaPath);
  return {
    total: midias.length,
    recentes: midias
      .slice(-limite)
      .reverse()
      .map((r) => ({ id: r.id, tipo: r.type, mediaPath: r.mediaPath as string, timestamp: r.timestamp })),
  };
}

export type Tom = 'ok' | 'neutro' | 'warn' | 'danger';

const ESTADO_CONTRATO: Record<Contrato['estado'], { rotulo: string; tom: Tom }> = {
  ativo: { rotulo: 'active', tom: 'ok' },
  pausado: { rotulo: 'paused', tom: 'warn' },
  encerrado: { rotulo: 'ended', tom: 'danger' },
  sem: { rotulo: 'no contract', tom: 'neutro' },
};

function reais(valor: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: Number.isInteger(valor) ? 0 : 2,
    maximumFractionDigits: 2,
  })
    .format(valor)
    .replace(/ /g, ' ');
}

/** Days between two pure dates (YYYY-MM-DD), with no timezone in between. */
function diasEntre(de: string, ate: string): number {
  return Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / DIA_MS);
}

function diaMes(ymd: string): string {
  return `${MESES[Number(ymd.slice(5, 7)) - 1] ?? ''} ${Number(ymd.slice(8, 10))}`;
}

function mesAno(ymd: string): string {
  return `${MESES[Number(ymd.slice(5, 7)) - 1] ?? ''} ${ymd.slice(0, 4)}`;
}

/** How long until the date: "em 23 dias", "amanhã", "vence hoje", "venceu há 3 dias". */
function falta(fim: string, hoje: string): string {
  const d = diasEntre(hoje, fim);
  if (d === 0) return 'due today';
  if (d === 1) return 'tomorrow';
  if (d > 1) return `in ${d} days`;
  return d === -1 ? 'expired yesterday' : `expired ${-d} days ago`;
}

export function resumoContrato(
  c: Contrato | null,
  hoje: string,
): { estado: { rotulo: string; tom: Tom }; valor: string | null; inicio: string | null; renova: string | null } {
  if (!c) return { estado: ESTADO_CONTRATO.sem, valor: null, inicio: null, renova: null };
  return {
    estado: ESTADO_CONTRATO[c.estado],
    valor: c.valorMensal !== null ? `Monthly · ${reais(c.valorMensal)}` : null,
    inicio: c.inicio ? mesAno(c.inicio) : null,
    renova: c.fim ? `${diaMes(c.fim)}, ${falta(c.fim, hoje)}` : null,
  };
}

/** The panel signal in a few words, for the client chip. */
export function rotuloSinal(s: Sinal, c: Contrato | null, hoje: string): { texto: string; tom: Tom } {
  switch (s) {
    case 'encerrado-ativo':
      return { texto: 'contract ended', tom: 'danger' };
    case 'sem-contrato-ativo':
      return { texto: 'active, no contract', tom: 'warn' };
    case 'pausado-ativo':
      return { texto: 'paused, but active', tom: 'warn' };
    case 'sem-entrega-30d':
      return { texto: 'no delivery in 30 days', tom: 'warn' };
    case 'acima-do-contrato':
      return { texto: 'over contract', tom: 'warn' };
    case 'renovacao-30d': {
      if (!c?.fim) return { texto: 'renews within 30 days', tom: 'neutro' };
      const d = diasEntre(hoje, c.fim);
      const quando = d <= 0 ? 'renews today' : d === 1 ? 'renews tomorrow' : `renews in ${d} days`;
      return { texto: quando, tom: 'neutro' };
    }
  }
}

/** "cliente desde mar 2025" from the contract; with no start, "conversa desde" the first message. */
export function desdeQuando(c: Contrato | null, primeiraMensagem: string | null): string | null {
  if (c?.inicio) return `client since ${mesAno(c.inicio)}`;
  if (!primeiraMensagem) return null;
  const dia = chaveDia(primeiraMensagem);
  return dia ? `chatting since ${mesAno(dia)}` : null;
}

// ── Dates (Brasília) ─────────────────────────────────────────────────────

const FMT_DIA = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' });
const FMT_HORA = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit', hour12: false });

/** YYYY-MM-DD of the instant in Brasília ("" if invalid). */
export function chaveDia(iso: string): string {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? '' : FMT_DIA.format(t);
}

export function horaCurta(iso: string | null | undefined): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  return Number.isNaN(t) ? '' : FMT_HORA.format(t);
}

/** The time if it is today, "ontem", or the short date (with the year if not the current year). */
export function quandoCurto(iso: string | null | undefined, agoraMs: number): string {
  if (!iso) return '';
  const dia = chaveDia(iso);
  if (!dia) return '';
  const hoje = FMT_DIA.format(agoraMs);
  if (dia === hoje) return horaCurta(iso);
  if (dia === FMT_DIA.format(agoraMs - DIA_MS)) return 'yesterday';
  const curta = `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
  return dia.slice(0, 4) === hoje.slice(0, 4) ? curta : `${curta}/${dia.slice(2, 4)}`;
}

/** Separador de dia da conversa: "hoje", "ontem", "12 de agosto" (com ano se for outro). */
export function rotuloDia(iso: string, agoraMs: number): string {
  const dia = chaveDia(iso);
  if (!dia) return '';
  const hoje = FMT_DIA.format(agoraMs);
  if (dia === hoje) return 'today';
  if (dia === FMT_DIA.format(agoraMs - DIA_MS)) return 'yesterday';
  const base = `${MESES_LONGOS[Number(dia.slice(5, 7)) - 1] ?? ''} ${Number(dia.slice(8, 10))}`;
  return dia.slice(0, 4) === hoje.slice(0, 4) ? base : `${base}, ${dia.slice(0, 4)}`;
}

// ── Client panel data (built on the server) ───────────────────────────

export interface SinalCliente {
  id: Sinal;
  texto: string;
  tom: Tom;
  /** The whole sentence of the panel, for the chip title. */
  explicacao: string;
}

export interface PainelCliente {
  slug: string;
  nome: string;
  tipo: 'grupo' | 'dm';
  avatarPath: string | null;
  /** "cliente desde mar 2025" or "conversa desde ago 2026". */
  desde: string | null;
  pessoas: Pessoa[];
  midia: { total: number; recentes: MidiaResumo[] };
  /** What only the owner sees: organization, contract and signals. Null in the team area. */
  dono: null | {
    etiquetas: string[];
    conhecidas: string[];
    sinais: SinalCliente[];
    contrato: Contrato | null;
    resumo: ReturnType<typeof resumoContrato>;
    entregas: { d30: number; total: number };
  /** Client messages in 30 days (what the plan limit counts). */
    mensagensCliente30d: number;
  /** Client message limit in 30 days in the contract; null = no limit. */
    limiteMensagens: number | null;
  /** Team accounts with this chat released. */
    equipe: Array<{ login: string; nome: string }>;
    autonomo: boolean;
    silenciado: boolean;
  };
}
