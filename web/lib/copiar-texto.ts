/** Result of copying a text to the clipboard. */
export type ResultadoCopia = "copiado" | "sem-clipboard" | "recusado";

/** Subset of the Clipboard API used here (`navigator.clipboard`). */
export type ClipboardLike = { writeText(texto: string): Promise<void> } | null | undefined;

/**
 * Copies the text and says what happened. Outside a secure origin (http without TLS, LAN IP)
 * `navigator.clipboard` does not exist: this becomes "sem-clipboard", instead of failing silently.
 */
export async function copiarTexto(texto: string, clipboard: ClipboardLike): Promise<ResultadoCopia> {
  if (!clipboard?.writeText) return "sem-clipboard";
  try {
    await clipboard.writeText(texto);
    return "copiado";
  } catch {
    return "recusado";
  }
}

/** How long the feedback stays visible: a short confirmation, a longer failure notice so it can be read. */
export function duracaoAvisoMs(r: ResultadoCopia): number {
  return r === "copiado" ? 2000 : 5000;
}

/** Text shown in the bubble for each result. */
export function textoCopia(r: ResultadoCopia): string {
  if (r === "copiado") return "Copiado";
  if (r === "sem-clipboard") return "Não copiou: sem https neste endereço. Selecione o texto.";
  return "Não copiou: o navegador recusou. Selecione o texto.";
}
