/**
 * Which section of a long page is being read, to mark the right item in the
 * side navigation (Configurações). It is the last section whose top has already crossed the reading
 * line, a bit below the visible top. At the end of scrolling the last
 * section counts, even if it is too short to reach the line.
 */

export interface PosicaoSecao {
  id: string;
  /** Distance from the top of the scrollable content to the top of the section, in px. */
  topo: number;
}

export interface Rolagem {
  /** scrollTop */
  topo: number;
  /** clientHeight */
  altura: number;
  /** scrollHeight */
  total: number;
}

const FOLGA_FIM = 2;

export function secaoAtiva(secoes: PosicaoSecao[], rolagem: Rolagem, linha = 120): string | null {
  if (secoes.length === 0) return null;
  const ordenadas = [...secoes].sort((a, b) => a.topo - b.topo);
  const rola = rolagem.total > rolagem.altura;
  if (rola && rolagem.topo + rolagem.altura >= rolagem.total - FOLGA_FIM) {
    return ordenadas[ordenadas.length - 1].id;
  }
  let ativa = ordenadas[0].id;
  for (const s of ordenadas) {
    if (s.topo > rolagem.topo + linha) break;
    ativa = s.id;
  }
  return ativa;
}
