/**
 * The operator addresses every interlocutor as "você". Second-person singular
 * pronouns reveal text that is not theirs; nothing the collector sends on their behalf
 * may carry that. Mirrors the panel rule (`web/lib/voz-guard.ts`) because
 * the collector does not import panel code.
 */
const TRATAMENTO_RE = /\b(tu|teu|teus|tua|tuas|ti|contigo)\b/gi;

/** Wrong-address words found, in order; empty when the text is ok. */
export function tratamentoErrado(texto: string): string[] {
  return [...texto.matchAll(TRATAMENTO_RE)].map((m) => m[1] ?? m[0]);
}
