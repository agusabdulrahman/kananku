/**
 * Splits the AI text into 1-3 bubbles, like a human typing out thoughts.
 * Pure (no I/O) so it is testable. Rules: short text is not split; a paragraph is the
 * natural break; a single long paragraph splits by sentence aiming at the
 * profile's target size; max 3 bubbles (the excess merges into the last one).
 */
export interface PerfilEnvio {
  tamanhoMedioBalao: number;
  /** Measured typing speed (chars/s); null = use the plan default. */
  charsPorSegundo: number | null;
  pausaEntreBaloes_s: number | null;
  /** Median client message → operator's 1st reply. */
  latenciaMediana_s: number | null;
  /** Median operator message → client's next one. */
  latenciaClienteMediana_s: number | null;
}

export const PERFIL_DEFAULT: PerfilEnvio = {
  tamanhoMedioBalao: 120,
  charsPorSegundo: null,
  pausaEntreBaloes_s: null,
  latenciaMediana_s: null,
  latenciaClienteMediana_s: null,
};

const CURTO = 80;
const MAX_BALOES = 3;

export function quebrarEmBaloes(texto: string, perfil: PerfilEnvio = PERFIL_DEFAULT): string[] {
  const t = texto.trim();
  if (!t) return [];
  if (t.length <= CURTO) return [t];

  const paragrafos = t
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const partes =
    paragrafos.length > 1 ? paragrafos : quebrarPorSentenca(t, perfil.tamanhoMedioBalao);

  if (partes.length <= MAX_BALOES) return partes;
  // The excess becomes ONE bubble, but each part stays a paragraph: joining
  // with a space would produce a run-on block with sentences glued together.
  return [...partes.slice(0, MAX_BALOES - 1), partes.slice(MAX_BALOES - 1).join('\n\n')];
}

/** Joins sentences until close to the target; never cuts mid-sentence.
 * Sentence end = punctuation followed by a SPACE (or end of text); a period attached
 * to another character (version 2.1.0, decimal 3.75, URL) is not a boundary. */
function quebrarPorSentenca(texto: string, alvo: number): string[] {
  if (texto.length <= alvo * 1.5) return [texto];
  const sentencas = texto.split(/(?<=[.!?])\s+/);
  const baloes: string[] = [];
  let atual = '';
  for (const s of sentencas) {
    if (atual && `${atual} ${s}`.length > alvo * 1.4) {
      baloes.push(atual);
      atual = s;
    } else {
      atual = atual ? `${atual} ${s}` : s;
    }
  }
  if (atual) baloes.push(atual);
  return baloes.flatMap((b) => (b.length > alvo * 2 ? quebrarPorPalavra(b, alvo) : [b]));
}

/** Last resort for text without punctuation: splits by word near the target. */
function quebrarPorPalavra(texto: string, alvo: number): string[] {
  const palavras = texto.split(' ');
  const out: string[] = [];
  let atual = '';
  for (const p of palavras) {
    if (atual && `${atual} ${p}`.length > alvo * 1.3) {
      out.push(atual);
      atual = p;
    } else {
      atual = atual ? `${atual} ${p}` : p;
    }
  }
  if (atual) out.push(atual);
  return out;
}
