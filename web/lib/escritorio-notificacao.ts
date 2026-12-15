/**
 * New-message notification in the 2D office: translates an event from the SSE stream
 * (`/api/events`) into the project that should react (NPC, bubble, sound) and limits the
 * cadence of the sounds so a burst of messages does not become a siren.
 * Pure module, no DOM: the time state comes in as a parameter.
 */

export interface EventoMensagemSse {
  slug?: string;
  fromMe?: boolean;
  senderName?: string | null;
  sender?: string | null;
  text?: string | null;
  type?: string | null;
  origem?: string | null;
  /** ISO (as the collector writes it), ms or epoch seconds. */
  timestamp?: string | number | null;
  ts?: string | number | null;
}

/** A message older than this is a reconnection replay, not a new arrival: it does not notify. */
export const IDADE_MAX_NOTIFICAVEL_MS = 90_000;

/** Epoch ms of the message timestamp, or null if absent/unreadable. */
export function epochDaMensagem(evento: EventoMensagemSse): number | null {
  const bruto = evento.timestamp ?? evento.ts;
  if (bruto === null || bruto === undefined || bruto === '') return null;
  if (typeof bruto === 'number') {
    if (!Number.isFinite(bruto)) return null;
    // Below 1e12 it only fits seconds (epoch ms exceed that since 2001)
    return bruto < 1e12 ? bruto * 1000 : bruto;
  }
  const n = Number(bruto);
  if (/^\d+$/.test(bruto) && Number.isFinite(n)) return n < 1e12 ? n * 1000 : n;
  const t = Date.parse(bruto);
  return Number.isNaN(t) ? null : t;
}

/** Minimal slice of the client that the office needs to resolve DM → project. */
export interface ClienteNotificavel {
  slug: string;
  contatosVinculados?: Array<{ dmSlug?: string | null; dmSlugs?: string[]; nome?: string }>;
}

export interface MensagemInterpretada {
  /** Slug of the project (NPC) that receives the notification. */
  slugProjeto: string;
  /** Slug of the chat where the message arrived (the project itself or the linked DM). */
  origemSlug: string;
  /** Who wrote it, as the preview should show. */
  autor: string;
  /** Short text or a label by media type. */
  previa: string;
  tipo: string;
}

export const PREVIA_MAX_CHARS = 90;

const ROTULO_POR_TIPO: Record<string, string> = {
  audio: '[áudio]',
  ptt: '[áudio]',
  image: '[imagem]',
  video: '[vídeo]',
  gif: '[vídeo]',
  document: '[documento]',
  sticker: '[figurinha]',
};

/** Shortened message text, or the type label when there is no text. */
export function previaDaMensagem(evento: EventoMensagemSse): string {
  const texto = (evento.text ?? '').replace(/\s+/g, ' ').trim();
  if (texto) {
    return texto.length > PREVIA_MAX_CHARS ? `${texto.slice(0, PREVIA_MAX_CHARS).trimEnd()}…` : texto;
  }
  const tipo = (evento.type ?? '').toLowerCase();
  return ROTULO_POR_TIPO[tipo] ?? '[mensagem]';
}

/**
 * Resolves which project the message falls on. A message from the account itself (collector
 * echo, the operator manual reply) does not notify. A slug that is a visible
 * project is itself; a slug that is a contact linked DM notifies the
 * contact project (the first that links it); otherwise, nothing.
 */
export function interpretarEventoMensagem(
  payload: unknown,
  clientes: ClienteNotificavel[],
  agora: number = Date.now(),
): MensagemInterpretada | null {
  if (!payload || typeof payload !== 'object') return null;
  const evento = payload as EventoMensagemSse;
  if (evento.fromMe) return null;
  const slug = typeof evento.slug === 'string' ? evento.slug.trim() : '';
  if (!slug) return null;
  // SSE reconnection re-emits the gap (Last-Event-ID): an old message does not become an alert
  const epoch = epochDaMensagem(evento);
  if (epoch !== null && agora - epoch > IDADE_MAX_NOTIFICAVEL_MS) return null;

  let slugProjeto: string | null = null;
  let autorContato: string | undefined;
  for (const c of clientes) {
    if (c.slug === slug) {
      slugProjeto = c.slug;
      break;
    }
    const contato = (c.contatosVinculados ?? []).find(
      (ct) => ct.dmSlug === slug || (ct.dmSlugs ?? []).includes(slug),
    );
    if (contato) {
      slugProjeto = c.slug;
      autorContato = contato.nome;
      break;
    }
  }
  if (!slugProjeto) return null;

  const autorBruto = (evento.senderName ?? '').trim() || autorContato || (evento.sender ?? '').split('@')[0] || 'Cliente';
  const autor = slugProjeto === slug ? autorBruto : `${autorBruto} (DM)`;

  return {
    slugProjeto,
    origemSlug: slug,
    autor,
    previa: previaDaMensagem(evento),
    tipo: (evento.type ?? 'text').toLowerCase(),
  };
}

export const FREIO_POR_SLUG_MS = 3_000;
export const FREIO_GLOBAL_MS = 1_000;
/** Window in which another sound trigger (state transition) yields to the message sound. */
export const TOCOU_RECENTEMENTE_MS = 2_000;

/**
 * Sound brake: at most one per slug every 3 s and one global every 1 s.
 * A burst of messages from the same client = one sound; two clients in the same
 * second = one sound.
 */
export class FreioPorChat {
  private ultimoPorSlug = new Map<string, number>();
  private ultimoGlobal = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly porSlugMs = FREIO_POR_SLUG_MS,
    private readonly globalMs = FREIO_GLOBAL_MS,
  ) {}

  /** `true` when the sound may play now; records the instant when it releases. */
  permitir(slug: string, agora: number = Date.now()): boolean {
    if (agora - this.ultimoGlobal < this.globalMs) return false;
    const ultimo = this.ultimoPorSlug.get(slug);
    if (ultimo !== undefined && agora - ultimo < this.porSlugMs) return false;
    this.ultimoPorSlug.set(slug, agora);
    this.ultimoGlobal = agora;
    return true;
  }

  /**
   * Has a sound already gone out in the last `janelaMs` (for the slug, or any one without a slug)?
   * It serves another trigger (e.g. transition to "waiting") not to play on top.
   * It only queries, does not record.
   */
  tocouRecentemente(slug?: string, agora: number = Date.now(), janelaMs = TOCOU_RECENTEMENTE_MS): boolean {
    if (agora - this.ultimoGlobal < janelaMs) return true;
    if (slug === undefined) return false;
    const ultimo = this.ultimoPorSlug.get(slug);
    return ultimo !== undefined && agora - ultimo < janelaMs;
  }
}
