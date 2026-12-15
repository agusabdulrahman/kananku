/**
 * Form-of-address guard: the operator addresses the interlocutor as "você/vc", never
 * as "tu".
 *
 * It is not a style preference — it is measured. In the 2,405 work messages
 * they wrote before any automation existed, "tu" appears ZERO times against 187
 * of "vc/você". When the automation started writing for them, "tu/teu/tua/ti"
 * leaked 930 times across 30 chats, and it was the first thing an interlocutor
 * could find strange: the text gives the person away.
 *
 * A false positive is the costly mistake here (it would block a legitimate send), so the
 * check matches a whole word and ignores any word that merely contains
 * those letters — situação, atua, tutorial, tudo, estatuto.
 */

const PRONOMES = ["tu", "teu", "tua", "teus", "tuas", "ti", "contigo", "tigo"] as const;

// \b is not enough: it needs a boundary that respects accents, otherwise "atua" matches.
const RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(${PRONOMES.join("|")})(?![\\p{L}\\p{N}])`,
  "giu",
);

/**
 * Returns the second-person pronouns found, in the order in which
 * they appear and without repeats. An empty list = correct form of address.
 */
export function tratamentoErrado(texto: string): string[] {
  const achados: string[] = [];
  for (const m of texto.matchAll(RE)) {
    const palavra = m[1]?.toLowerCase();
    if (palavra && !achados.includes(palavra)) achados.push(palavra);
  }
  return achados;
}

/** Ready-made sentence to explain the refusal to whoever tried to send. */
export function avisoDeTratamento(achados: string[]): string {
  return (
    `tratamento errado: ${achados.map((a) => `"${a}"`).join(", ")}. ` +
    `O operador trata por "você"/"vc" — "tu" aparece ZERO vezes nas 2.405 mensagens ` +
    `de trabalho dele. Reescreva com você/vc/seu/sua e envie de novo.`
  );
}
