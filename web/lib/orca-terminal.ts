/**
 * Pure part of the Orca terminal on the web: screen comparison, building the frame
 * for xterm.js and translating keys typed in the browser into calls to the
 * Orca CLI (`orca terminal send`). No I/O, to be testable.
 *
 * What the CLI offers (measured): `terminal read --screen` returns the screen
 * already rendered without ANSI escapes (there is no colored output); `--cursor` only exists
 * in stream mode, which stacks TUI fragments and does not fit here. `terminal
 * send --text` without `--enter` writes the raw bytes to the PTY (arrows, Esc, DEL,
 * Ctrl+C go through), and `--interrupt` is the Ctrl+C "understood" by the agent.
 */

export interface TelaTerminal {
  tail: string[];
  status?: string | null;
  /** Composer draft (what is being typed), outside the `tail`. */
  draft?: string | null;
}

/**
 * FNV-1a hash (32 bits) of the screen: cheap and stable to detect change between
 * reads. tail, status and draft go in: a changing draft is also a new frame.
 */
export function hashTela(tela: TelaTerminal): string {
  // Separator outside the alphabet of a terminal screen: "a\nb" ≠ ["a", "b"].
  const texto = `${tela.status ?? ''}\u0000${tela.draft ?? ''}\u0000${tela.tail.join('\u0001')}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** Sequence that takes the cursor to the corner and clears screen and scrollback before repainting. */
export const LIMPAR_TELA_XTERM = '\x1b[H\x1b[2J\x1b[3J';

/**
 * Builds the frame that repaints xterm with the whole screen in a single `write`,
 * so the browser swaps the picture at once, without flicker. The Orca screen is
 * always "the last N rendered lines", so repainting is the right
 * strategy: there is no incremental history to preserve.
 */
export function montarFrameXterm(tail: string[]): string {
  const linhas = tail.map((l) => l.replace(/\r?\n/g, ' '));
  return `${LIMPAR_TELA_XTERM}${linhas.join('\r\n')}`;
}

// Ranges that take up two cells in the terminal (CJK, emoji, wide symbols) and
// combining marks/variation selectors, which take up none.
const LARGO = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
const INVISIVEL = /[̀-ͯ​-‍︀-️]/u;

/** Width in cells of a line, as the terminal renders it. */
export function larguraVisual(linha: string): number {
  let n = 0;
  for (const ch of linha) {
    if (INVISIVEL.test(ch)) continue;
    n += LARGO.test(ch) ? 2 : 1;
  }
  return n;
}

/**
 * Columns xterm needs to have so that no screen line wraps: the Orca screen
 * comes from a wide terminal and wrapping it in the narrow drawer scrambles the
 * TUI; better to keep the real width and scroll horizontally.
 */
export function colunasParaTela(tail: string[], colunasDisponiveis: number): number {
  const maior = tail.reduce((m, l) => Math.max(m, larguraVisual(l)), 0);
  return Math.max(Math.max(1, colunasDisponiveis), maior);
}

export interface PlanoEnvioTecla {
  tipo: 'texto' | 'interrupt';
  /** Arguments for `orca terminal send --terminal <handle> ...` (without the handle). */
  args: string[];
}

const CTRL_C = '\x03';

/**
 * Translates a batch of keys coming from xterm `term.onData` into calls to the
 * CLI. Everything goes raw (`--text` without `--enter`), including Enter (`\r`) and
 * escape sequences, because that is exactly what a terminal would send to the PTY.
 * Ctrl+C becomes `--interrupt`, which Orca delivers the way the agent understands it.
 * A value starting with `--` would be read by the CLI as a flag, so it goes out in
 * two writes (`-` and the rest).
 */
export function mapearTeclasParaCli(data: string): PlanoEnvioTecla[] {
  const planos: PlanoEnvioTecla[] = [];
  if (!data) return planos;

  const empurrarTexto = (texto: string) => {
    if (!texto) return;
    if (texto.startsWith('--')) {
      planos.push({ tipo: 'texto', args: ['--text', '-'] });
      texto = texto.slice(1);
    }
    planos.push({ tipo: 'texto', args: ['--text', texto] });
  };

  let buffer = '';
  for (const ch of data) {
    if (ch === CTRL_C) {
      empurrarTexto(buffer);
      buffer = '';
      planos.push({ tipo: 'interrupt', args: ['--interrupt'] });
      continue;
    }
    buffer += ch;
  }
  empurrarTexto(buffer);
  return planos;
}

/** Registry of terminals watched by the stream: handle → instant (ms) until which it holds. */
export type WatchTerminais = Record<string, number>;

/** Returns only the handles whose deadline has not yet expired. */
export function filtrarWatchValido(watch: WatchTerminais | null | undefined, agora: number): string[] {
  if (!watch || typeof watch !== 'object') return [];
  return Object.entries(watch)
    .filter(([handle, ate]) => Boolean(handle) && typeof ate === 'number' && ate > agora)
    .map(([handle]) => handle);
}

/** Relay interval: short while someone watches a terminal, normal otherwise. */
export function intervaloRelay(assistidos: number, normalMs: number, assistidoMs = 1500): number {
  return assistidos > 0 ? Math.min(assistidoMs, normalMs) : normalMs;
}
