/**
 * Canonical JID of a DM. The number someone types is not always the account's
 * JID: in Brazil, many accounts are registered without the ninth digit, and
 * WhatsApp accepts sending to the "wrong" JID with no error at all (one tick, never
 * delivered). Only WhatsApp itself knows the right JID, so every send
 * to a phone number goes through here first; groups and `@lid` are already
 * canonical and pass straight through.
 */

export class NumeroInexistente extends Error {
  override name = 'NumeroInexistente';
}

export type CheckNumber = (numero: string) => Promise<{ exists: boolean; jid: string | null }>;

export interface JidResolvido {
  jid: string;
  /** The requested JID, when it differs from the canonical one (e.g. it came with the ninth digit). */
  corrigidoDe?: string;
}

const TTL_POSITIVO_MS = 24 * 3600_000;
/** Someone not on WhatsApp today may be there shortly: a negative result expires quickly. */
const TTL_NEGATIVO_MS = 10 * 60_000;
const MAX_CACHE = 2000;

const SUFIXO_PN = '@s.whatsapp.net';

export function criarResolvedorDeJid(
  checkNumber: CheckNumber,
  opts: { agora?: () => number } = {},
): (jid: string) => Promise<JidResolvido> {
  const agora = opts.agora ?? Date.now;
  const cache = new Map<string, { em: number; jid: string | null }>();

  return async (jid) => {
    if (!jid.endsWith(SUFIXO_PN)) return { jid };
    const numero = (jid.split('@')[0] ?? '').split(':')[0] ?? '';
    if (!/^\d{8,}$/.test(numero)) return { jid };

    const pedido = `${numero}${SUFIXO_PN}`;
    const hit = cache.get(numero);
    let canonico: string | null;
    if (hit && agora() - hit.em < (hit.jid ? TTL_POSITIVO_MS : TTL_NEGATIVO_MS)) {
      canonico = hit.jid;
    } else {
      try {
        const r = await checkNumber(numero);
        canonico = r.exists && r.jid ? r.jid : null;
      } catch {
        // A lookup that is down must not block sending to a known contact.
        return { jid: pedido };
      }
      if (cache.size >= MAX_CACHE) {
        const maisAntigo = cache.keys().next().value;
        if (maisAntigo !== undefined) cache.delete(maisAntigo);
      }
      cache.set(numero, { em: agora(), jid: canonico });
    }
    if (!canonico) throw new NumeroInexistente(`the number ${numero} is not on WhatsApp`);
    return canonico === pedido ? { jid: canonico } : { jid: canonico, corrigidoDe: jid };
  };
}
