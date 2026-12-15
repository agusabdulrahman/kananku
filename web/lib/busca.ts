/**
 * Search of the panel lists (groups, people, conversations, contacts): accent- and
 * case-insensitive, by fragment anywhere in the text. Pure, for the screen to import directly.
 */

export function normalizarBusca(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** An empty query matches everything; with several texts, one containing the fragment is enough. */
export function casaBusca(textos: string | string[], consulta: string): boolean {
  const q = normalizarBusca(consulta.trim());
  if (!q) return true;
  const lista = Array.isArray(textos) ? textos : [textos];
  return lista.some((t) => normalizarBusca(t).includes(q));
}

/**
 * MCP text search (`buscar`): matches `termo` without accents or case in the text
 * or in the message transcription. An empty or whitespace-only term never matches.
 */
export function casaMensagemBusca(
  msg: { text: string; transcript?: string | null },
  termo: string,
): boolean {
  const alvo = normalizarBusca(termo.trim());
  if (!alvo) return false;
  return (
    normalizarBusca(msg.text).includes(alvo) ||
    (msg.transcript ? normalizarBusca(msg.transcript).includes(alvo) : false)
  );
}
