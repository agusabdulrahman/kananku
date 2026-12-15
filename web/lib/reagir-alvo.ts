import { slugify } from './slug';

/**
 * History folder for `reagir`: uses the canonical slug returned by
 * `resolveDestino` (jid/name/dm → real folder). `slugify(grupo)` alone
 * turns a jid into `120363...-g-us` / `5511...-s-whatsapp-net` and loses
 * renamed groups — the folder does not exist and fromMe/participant stay empty.
 */
export function pastaDoChat(destino: { slug?: string }, grupo: string): string {
  return destino.slug ?? slugify(grupo);
}

/** Minimal fields of the target message to build the reaction key. */
export type MsgAlvoReacao = {
  id: string;
  fromMe?: boolean;
  sender?: string | null;
};

export type AlvoReacao =
  | { found: true; fromMe: boolean; participant?: string }
  | { found: false };

/**
 * Resolves fromMe/participant of the reaction from the history.
 * Returns `found: false` when the msgId is not in the folder — the caller
 * must fail instead of sending the reaction with an incomplete key.
 */
export function alvoDaReacao(msgs: MsgAlvoReacao[], msgId: string): AlvoReacao {
  const alvo = msgs.find((m) => m.id === msgId);
  if (!alvo) return { found: false };
  const fromMe = alvo.fromMe === true;
  return {
    found: true,
    fromMe,
    participant: fromMe ? undefined : (alvo.sender ?? undefined),
  };
}
