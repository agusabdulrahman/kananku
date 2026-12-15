import type { MessageView } from './data';

/**
 * mediaPath of the LAST message among the given `tipos` (scans from back to front).
 * Removes the friction of calling ler_mensagens just to extract an opaque path before
 * transcrever/ver_imagem/etc. — the dominant case is "the media that JUST
 * arrived". null if there is no media of those types. Pure/testable function.
 */
export function ultimaMidiaPath(msgs: MessageView[], tipos: readonly string[]): string | null {
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.mediaPath && tipos.includes(m.type)) return m.mediaPath;
  }
  return null;
}
