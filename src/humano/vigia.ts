/**
 * Reacts to what arrives in the chat while a ticket is alive: client spoke
 * (postpones; mid-delivery, interrupts), operator replied by hand
 * (interrupts), client typing (holds). Pure over EstadoFila; whoever
 * aborts the AbortController and persists is the worker.
 */
import type { InboundMessage, InboundPresence } from '../core/message.js';
import {
  clienteDigitando,
  clienteParou,
  type EstadoFila,
  interromper,
  registrarMensagemNova,
  type Ticket,
  ticketVivo,
} from './fila-core.js';

export type MsgVigia = Pick<InboundMessage, 'groupJid' | 'fromMe' | 'sender' | 'origem' | 'ator'>;
export type PresencaVigia = Pick<InboundPresence, 'chatJid' | 'participant' | 'state'>;

export const userPart = (jid: string): string => (jid.split('@')[0] ?? '').split(':')[0] ?? '';

export function aoReceberMensagem(
  e: EstadoFila,
  msg: MsgVigia,
  equipe: Set<string>,
  agora: number,
  rng: () => number,
): { ticket: Ticket; acao: 'adiou' | 'interrompeu' } | null {
  const jid = msg.groupJid;
  const vivo = ticketVivo(e, jid);
  if (!vivo) return null;
  if (msg.fromMe) {
    // A person replied (phone, web or panel): the agent steps aside.
    // The echo of the queue's own bubbles has no `ator`, so it does not interrupt.
    const humano = msg.origem === 'celular' || msg.origem === 'web' || msg.ator === 'painel';
    if (!humano) return null;
    const t = interromper(e, { jid }, 'operador_respondeu', agora);
    return t ? { ticket: t, acao: 'interrompeu' } : null;
  }
  if (equipe.has(userPart(msg.sender))) return null;
  const antes = vivo.estado;
  const t = registrarMensagemNova(e, jid, agora, rng);
  if (!t) return null;
  return { ticket: t, acao: antes === 'entregando' ? 'interrompeu' : 'adiou' };
}

export function aoPresenca(
  e: EstadoFila,
  p: PresencaVigia,
  agora: number,
): 'digitando' | 'parou' | null {
  if (!ticketVivo(e, p.chatJid)) return null;
  if (p.state === 'composing' || p.state === 'recording') {
    clienteDigitando(e, p.chatJid, agora);
    return 'digitando';
  }
  clienteParou(e, p.chatJid);
  return 'parou';
}
