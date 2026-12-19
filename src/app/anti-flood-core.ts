/**
 * Anti-flood: pure rules that decide whether a send may go out.
 *
 * Applies to every send that goes through the control API (MCP, panel, scripts),
 * never to what the operator types on their own phone. The refusal comes with the
 * reason and what to do instead, so that the caller (person or agent)
 * fixes the behavior instead of just waiting for time to pass.
 */

export type Regime = 'automacao' | 'painel';

export interface LimitesChat {
  /** Minimum interval between two sends to the same chat. */
  intervaloMin_s: number;
  /** Sends per chat in a 10 min window. */
  por10min: number;
  /** Sends per chat in a 1 h window. */
  porHora: number;
}

export interface LimitesGrupo extends LimitesChat {
  /** Sends quoting a message (reply) per group, per hour. */
  citacoesPorHora: number;
  /** Maximum age of the quoted message. */
  citacaoIdadeMax_min: number;
  /** How many messages may have arrived after the quoted one. */
  citacaoDistanciaMax: number;
  /** Maximum fraction of the group's messages in the last hour that may be from the account. */
  proporcaoMax: number;
  /** Floor of the proportion rule (an idle group does not block the 1st reply). */
  proporcaoPiso: number;
  /**
   * Distinct people (besides the account) who must have spoken in the last hour for the
   * proportion rule to apply. A support group with one or two clients is a conversation
   * between two: answering every question is expected, and the pacing already holds back the excess.
   */
  proporcaoMinPessoas: number;
}

export interface ConfigAntiFlood {
  ativo: boolean;
  grupo: LimitesGrupo;
  dm: LimitesChat;
  /** Automatic sends per hour summed across all chats of the account. */
  contaPorHora: number;
  /** Multiplier of the pacing limits for a person's send through the panel. */
  painelMultiplicador: number;
  /**
   * Refusals of a confirmed old quote in the same chat can block automation. The block lifts
   * by itself after `expira_h` hours (0 = only the operator releases it).
   */
  bloqueio: { recusas: number; janela_min: number; expira_h: number };
}

export const CONFIG_PADRAO: ConfigAntiFlood = {
  ativo: true,
  grupo: {
    intervaloMin_s: 20,
    por10min: 4,
    porHora: 12,
    citacoesPorHora: 6,
    citacaoIdadeMax_min: 30,
    citacaoDistanciaMax: 40,
    proporcaoMax: 0.1,
    proporcaoPiso: 3,
    proporcaoMinPessoas: 3,
  },
  dm: { intervaloMin_s: 5, por10min: 8, porHora: 30 },
  contaPorHora: 40,
  painelMultiplicador: 2,
  bloqueio: { recusas: 3, janela_min: 60, expira_h: 12 },
};

/** Merges a partial override (config file) over the default, ignoring junk. */
export function mesclarConfig(override: unknown): ConfigAntiFlood {
  const o = (override && typeof override === 'object' ? override : {}) as Record<string, unknown>;
  const num = (v: unknown, padrao: number) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : padrao;
  const sub = <T extends object>(v: unknown, padrao: T): T => {
    const src = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    const out = { ...padrao } as Record<string, unknown>;
    for (const k of Object.keys(padrao))
      out[k] = num(src[k], (padrao as Record<string, number>)[k] as number);
    return out as T;
  };
  return {
    ativo: typeof o.ativo === 'boolean' ? o.ativo : CONFIG_PADRAO.ativo,
    grupo: sub(o.grupo, CONFIG_PADRAO.grupo),
    dm: sub(o.dm, CONFIG_PADRAO.dm),
    contaPorHora: num(o.contaPorHora, CONFIG_PADRAO.contaPorHora),
    painelMultiplicador: num(o.painelMultiplicador, CONFIG_PADRAO.painelMultiplicador) || 1,
    bloqueio: sub(o.bloqueio, CONFIG_PADRAO.bloqueio),
  };
}

/** An admitted send (one reply, regardless of how many bubbles). */
export interface EnvioRegistrado {
  jid: string;
  em: number;
  regime: Regime;
  citou: boolean;
  ticket?: string;
}

/** Message seen in the chat (received or from the account itself), most recent last. */
export interface MensagemVista {
  id: string;
  em: number;
  fromMe: boolean;
  /** Who sent it (jid); joins consecutive bubbles from the same person into one utterance. */
  de?: string;
}

/** Consecutive bubbles from the same person, with less than this between them, are a single utterance. */
const JUNTA_FALA_MS = 2 * 60_000;

/**
 * Groups messages into utterances: someone who writes in several consecutive bubbles speaks once.
 * With no known sender, each message from third parties counts on its own.
 */
export function falas(msgs: readonly MensagemVista[]): MensagemVista[] {
  const quem = (m: MensagemVista) => (m.fromMe ? 'eu' : (m.de ?? `?${m.id}`));
  const out: MensagemVista[] = [];
  for (const m of msgs) {
    const ant = out[out.length - 1];
    if (ant && quem(ant) === quem(m) && m.em - ant.em < JUNTA_FALA_MS) {
      out[out.length - 1] = m;
      continue;
    }
    out.push(m);
  }
  return out;
}

export interface Pedido {
  jid: string;
  regime: Regime;
  agora: number;
  citar?: string;
}

export interface Contexto {
  /** Recently admitted sends (all chats). */
  envios: readonly EnvioRegistrado[];
  /** Recent messages of this chat, in chronological order. */
  chat: readonly MensagemVista[];
  /** Chat blocked for automation (since when). */
  bloqueadoDesde?: number;
}

export type Regra =
  | 'bloqueado'
  | 'intervalo'
  | 'ritmo_10min'
  | 'ritmo_hora'
  | 'ritmo_conta'
  | 'citacao_antiga'
  | 'citacoes'
  | 'proporcao';

export interface Recusa {
  ok: false;
  regra: Regra;
  /** Full sentence for the caller: what went over the limit and what to do. */
  mensagem: string;
  limite: number;
  atual: number;
  /** When the same attempt would pass (only in the pacing rules). */
  liberaEm?: number;
}

export type Decisao = { ok: true } | Recusa;

const MIN = 60_000;
const HORA = 60 * MIN;
const JANELA_RESPOSTA_RECENTE_MS = 5 * MIN;

export const ehGrupo = (jid: string): boolean => jid.endsWith('@g.us');

export function recebidaRecente(
  mensagem: MensagemVista | undefined,
  agora: number,
): mensagem is MensagemVista {
  return (
    !!mensagem &&
    !mensagem.fromMe &&
    mensagem.em <= agora &&
    agora - mensagem.em <= JANELA_RESPOSTA_RECENTE_MS
  );
}

/** "in 7 min", "in 40 s": relative, so as not to depend on timezone. */
export function emQuanto(ms: number): string {
  const s = Math.max(1, Math.ceil(ms / 1000));
  if (s < 60) return `in ${s} s`;
  const m = Math.ceil(s / 60);
  if (m < 60) return `in ${m} min`;
  const h = Math.floor(m / 60);
  const resto = m % 60;
  return resto ? `in ${h} h ${resto} min` : `in ${h} h`;
}

function idade(ms: number): string {
  const m = Math.round(ms / MIN);
  if (m < 60) return `${Math.max(1, m)} min`;
  const h = Math.floor(m / 60);
  return m % 60 >= 30 ? `${h}h30` : `${h} h`;
}

/** When the window frees a slot: the oldest inside it drops out. */
function liberaJanela(datas: number[], janela: number, limite: number): number {
  const ordenadas = [...datas].sort((a, b) => a - b);
  const idx = ordenadas.length - limite;
  return (ordenadas[Math.max(0, idx)] ?? 0) + janela;
}

/**
 * Decides whether the send goes out. Order: block, pacing (chat and account), and only for
 * automation in a group the conversation rules (quote, proportion).
 */
export function avaliar(cfg: ConfigAntiFlood, p: Pedido, ctx: Contexto): Decisao {
  if (!cfg.ativo) return { ok: true };
  const grupo = ehGrupo(p.jid);
  const auto = p.regime === 'automacao';
  const tipo = grupo ? 'grupo' : 'conversa';

  if (auto && ctx.bloqueadoDesde !== undefined) {
    const expira = cfg.bloqueio.expira_h * HORA;
    const liberaEm = expira > 0 ? ctx.bloqueadoDesde + expira : undefined;
    return {
      ok: false,
      regra: 'bloqueado',
      mensagem:
        'Automatic sending is blocked in this chat. Reread the recent messages and, if there is ' +
        'a pending reply, use liberar_anti_flood for this chat. The send limits still apply.' +
        (liberaEm ? ` The block expires ${emQuanto(liberaEm - p.agora)}.` : ''),
      limite: cfg.bloqueio.recusas,
      atual: cfg.bloqueio.recusas,
      ...(liberaEm ? { liberaEm } : {}),
    };
  }

  const lim: LimitesChat = grupo ? cfg.grupo : cfg.dm;
  const mult = auto ? 1 : cfg.painelMultiplicador;
  const doChat = ctx.envios.filter((e) => e.jid === p.jid).map((e) => e.em);

  const ultimo = Math.max(-Infinity, ...doChat);
  const intervalo = (lim.intervaloMin_s * 1000) / mult;
  if (p.agora - ultimo < intervalo) {
    const libera = ultimo + intervalo;
    return {
      ok: false,
      regra: 'intervalo',
      mensagem:
        `The previous send to this ${tipo} went out ${Math.round((p.agora - ultimo) / 1000)} s ago ` +
        `(minimum ${Math.round(intervalo / 1000)} s). Combine the content into a single message or try again ` +
        `${emQuanto(libera - p.agora)}.`,
      limite: Math.round(intervalo / 1000),
      atual: Math.round((p.agora - ultimo) / 1000),
      liberaEm: libera,
    };
  }

  for (const [janela, limite, regra, rotulo] of [
    [10 * MIN, Math.floor(lim.por10min * mult), 'ritmo_10min', '10 min'],
    [HORA, Math.floor(lim.porHora * mult), 'ritmo_hora', '1 hora'],
  ] as const) {
    const dentro = doChat.filter((t) => p.agora - t < janela);
    if (dentro.length >= limite) {
      const libera = liberaJanela(dentro, janela, limite);
      return {
        ok: false,
        regra,
        mensagem:
          `${dentro.length} sends to this ${tipo} in ${rotulo} (limit ${limite}). A person does not ` +
          'reply at this pace: consolidate what is missing into a single message, with names if needed, ' +
          `or try again ${emQuanto(libera - p.agora)}.`,
        limite,
        atual: dentro.length,
        liberaEm: libera,
      };
    }
  }

  if (auto) {
    const daConta = ctx.envios
      .filter((e) => e.regime === 'automacao' && p.agora - e.em < HORA)
      .map((e) => e.em);
    if (daConta.length >= cfg.contaPorHora) {
      const libera = liberaJanela(daConta, HORA, cfg.contaPorHora);
      return {
        ok: false,
        regra: 'ritmo_conta',
        mensagem:
          `${daConta.length} automatic sends in the last hour across all the account's chats ` +
          `(limit ${cfg.contaPorHora}). Prioritize what is urgent and try again ${emQuanto(libera - p.agora)}.`,
        limite: cfg.contaPorHora,
        atual: daConta.length,
        liberaEm: libera,
      };
    }
  }

  if (!auto || !grupo) return { ok: true };
  const g = cfg.grupo;
  const ultima = ctx.chat.at(-1);
  const respostaRecente =
    recebidaRecente(ultima, p.agora) && p.citar === ultima.id && ultima.em > ultimo;

  if (p.citar) {
    const idx = ctx.chat.findIndex((m) => m.id === p.citar);
    const cobertura = ctx.chat.length ? p.agora - (ctx.chat[0] as MensagemVista).em : 0;
    const idadeMax = g.citacaoIdadeMax_min * MIN;
    const citada = idx >= 0 ? (ctx.chat[idx] as MensagemVista) : undefined;
    const depois = idx >= 0 ? ctx.chat.length - 1 - idx : ctx.chat.length;
    const velha = citada ? p.agora - citada.em > idadeMax : cobertura > idadeMax;
    if (velha || depois > g.citacaoDistanciaMax) {
      const quando = citada ? `is ${idade(p.agora - citada.em)} old` : 'is old';
      return {
        ok: false,
        regra: 'citacao_antiga',
        mensagem:
          `The quoted message ${quando} and has ${depois} messages after it (limits ` +
          `${g.citacaoIdadeMax_min} min and ${g.citacaoDistanciaMax} messages). In a group you do not answer ` +
          'the history item by item: if the subject still matters, handle it in one general message, without quoting.',
        limite: g.citacaoDistanciaMax,
        atual: depois,
      };
    }

    const citacoes = ctx.envios.filter((e) => e.jid === p.jid && e.citou && p.agora - e.em < HORA);
    if (!respostaRecente && citacoes.length >= g.citacoesPorHora) {
      const libera = liberaJanela(
        citacoes.map((e) => e.em),
        HORA,
        g.citacoesPorHora,
      );
      return {
        ok: false,
        regra: 'citacoes',
        mensagem:
          `${citacoes.length} replies quoting someone in this group in the last hour (limit ` +
          `${g.citacoesPorHora}). Replying person by person in a group becomes flooding: prioritize what affects ` +
          'more people and reply in one general message, without quoting.',
        limite: g.citacoesPorHora,
        atual: citacoes.length,
        liberaEm: libera,
      };
    }
  }

  const ultimaHora = falas(ctx.chat.filter((m) => p.agora - m.em < HORA));
  const minhas = ultimaHora.filter((m) => m.fromMe).length;
  const pessoas = new Set(ultimaHora.filter((m) => !m.fromMe).map((m) => m.de ?? `?${m.id}`)).size;
  const permitidas = Math.max(g.proporcaoPiso, Math.ceil(ultimaHora.length * g.proporcaoMax));
  if (!respostaRecente && pessoas >= g.proporcaoMinPessoas && minhas >= permitidas) {
    return {
      ok: false,
      regra: 'proporcao',
      mensagem:
        `The account spoke ${minhas} of the ${ultimaHora.length} times in this group in the last hour (consecutive bubbles count as one turn) ` +
        `(limit ${Math.round(g.proporcaoMax * 100)}%, minimum ${g.proporcaoPiso}). In a group the account takes part, ` +
        'it does not dominate the conversation: pick only what matters most and leave the rest for later.',
      limite: permitidas,
      atual: minhas,
    };
  }

  return { ok: true };
}

/** How many attempts to quote confirmed history within the window block the chat. */
export function deveBloquear(
  cfg: ConfigAntiFlood,
  recusasDoChat: readonly number[],
  agora: number,
): boolean {
  const janela = cfg.bloqueio.janela_min * MIN;
  return recusasDoChat.filter((t) => agora - t < janela).length >= cfg.bloqueio.recusas;
}

/** Operator command in the self-chat: "libera <chat>" or "libera todos". */
export function parseLibera(texto: string): { alvo: string } | null {
  const m = /^\s*libera\s+(.+?)\s*$/i.exec(texto ?? '');
  return m?.[1] ? { alvo: m[1] } : null;
}
