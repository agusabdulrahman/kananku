import { type Contacts, numberFromJid, roleOf } from './contacts';
import { horaBRT } from './context';
import type { MessageView } from './data';

/** Short label for a message with no text (media, poll, etc.). */
const TYPE_LABEL: Record<string, string> = {
  audio: 'áudio',
  image: 'imagem',
  video: 'vídeo',
  gif: 'GIF',
  document: 'documento',
  sticker: 'figurinha',
  location: 'localização',
  contact: 'contato',
  poll: 'enquete',
  event: 'evento',
  call: 'chamada',
};

export interface Novidade {
  quem: string;
  quando: string; // UTC ISO
  hora_brt: string; // Brasília time already formatted (`quando` is UTC; see horaBRT)
  texto: string;
  type: string;
  /** Whether the message is a REPLY quoting another (reply): the quoted text and who
   * sent it. Without this, a loose "pode sim" is ambiguous; with the reply, the AI knows
   * what the client replied to. Absent when it is not a reply. */
  citacao?: string;
  citacao_de?: string;
}

export interface SelectNewResult {
  /** New CLIENT messages (not yours, not the team), in chronological order. */
  mensagens: Novidade[];
  /**
   * Largest timestamp among ALL messages after `since` (including filtered ones),
   * to advance the checkpoint without re-scanning. null if nothing new.
   */
  latest: string | null;
  /**
   * How many new messages (after `since`) were DISCARDED for not being from a
   * client — from "team" or another role (does NOT count own `fromMe` ones).
   * Serves to tell "nothing new" from "there was something new, but I filtered it all by
   * role" — a common case in an internal group where everyone is team. See the handler of
   * `novidades`.
   */
  ignoradasNaoCliente: number;
}

/** Readable text of a message (falls back to the type label when there is no text). */
function bodyOf(m: MessageView): string {
  const t = m.text?.trim();
  if (t) return t;
  return m.type !== 'text' ? `[${TYPE_LABEL[m.type] ?? m.type}]` : '';
}

/**
 * Selects the new messages (timestamp > since, strict) that came from a CLIENT
 * — discards the own ones (`fromMe`) and those of "my team". Pure and testable: does not touch IO.
 */
export function selectNew(
  msgs: MessageView[],
  since: string | undefined,
  contacts: Contacts,
): SelectNewResult {
  let latest: string | null = null;
  let ignoradasNaoCliente = 0;
  const mensagens: Novidade[] = [];

  for (const m of msgs) {
    if (since && !(m.timestamp > since)) continue;
    // Advances the checkpoint to the end of what was read, even when discarding the msg.
    if (!latest || m.timestamp > latest) latest = m.timestamp;
    if (m.fromMe === true) continue;
    if (roleOf(contacts, numberFromJid(m.sender)) !== 'client') {
      ignoradasNaoCliente++;
      continue;
    }
    mensagens.push({
      quem: m.senderName || m.sender,
      quando: m.timestamp,
      hora_brt: horaBRT(m.timestamp),
      texto: bodyOf(m),
      type: m.type,
      ...(m.quotedText ? { citacao: m.quotedText } : {}),
      ...(m.quotedSender
        ? { citacao_de: contacts.names.get(numberFromJid(m.quotedSender)) || m.quotedSender }
        : {}),
    });
  }

  return { mensagens, latest, ignoradasNaoCliente };
}
