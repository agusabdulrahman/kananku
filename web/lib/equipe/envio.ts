import { bloqueiosDe } from '../estilo/revisar';

const JANELA_MS = 30 * 60_000;

/** Texts the account sent in the chat in the last 30 min (basis of the repetition lock). */
export function recentesDaConta(
  records: { fromMe?: boolean; timestamp: string; text: string }[],
  agora: number,
): string[] {
  return records
    .filter((r) => r.fromMe && r.text && agora - Date.parse(r.timestamp) <= JANELA_MS)
    .map((r) => r.text);
}

/**
 * Records of all the slugs of the same conversation (DM split into phone × LID):
 * a bubble sent by one side also counts as a repeat on the other.
 */
export async function registrosDaConversa<T>(slugs: string[], ler: (slug: string) => Promise<T[]>): Promise<T[]> {
  return (await Promise.all(slugs.map(ler))).flat();
}

/**
 * The support agent writes like the operator: the review blocks apply, not the
 * score (calibrated for the AI). Returns the message to the composer, or null if it passes.
 */
export function motivoDeRecusa(texto: string, recentes: string[]): string | null {
  const b = bloqueiosDe([texto], recentes);
  if (!b.length) return null;
  return b.map((h) => `${h.motivo} — troque por: ${h.sugestao}`).join(' · ');
}
