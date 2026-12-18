/**
 * Computations for the kananku appearance: hue by name, initials and the wait ruler.
 * Pure and with no React dependency, to serve the server, the client and the tests.
 */

export type Matiz = 'red' | 'orange' | 'amber' | 'green' | 'teal' | 'sky' | 'indigo' | 'violet' | 'pink';

export const MATIZES: readonly Matiz[] = ['red', 'orange', 'amber', 'green', 'teal', 'sky', 'indigo', 'violet', 'pink'];

/** The same name always lands on the same hue, so the client has the same color on every screen. */
export function matizDoNome(nome: string): Matiz {
  let h = 7;
  for (const ch of nome.trim().toLocaleLowerCase('pt-BR')) {
    h = (Math.imul(h, 31) + (ch.codePointAt(0) ?? 0)) >>> 0;
  }
  return MATIZES[h % MATIZES.length] as Matiz;
}

export function corDoMatiz(m: Matiz): string {
  return `var(--color-hue-${m})`;
}

/** Everyday tags have a fixed color; any other uses the hue by name. */
const MATIZ_ETIQUETA: Record<string, Matiz> = {
  bug: 'red',
  contrato: 'indigo',
  proposta: 'amber',
  lead: 'violet',
  parceiro: 'teal',
};

export function matizDaEtiqueta(nome: string): Matiz {
  return MATIZ_ETIQUETA[nome.trim().toLocaleLowerCase('pt-BR')] ?? matizDoNome(nome);
}

const TRATAMENTOS = new Set(['dr', 'dra', 'sr', 'sra', 'srta', 'prof', 'profa']);

/** Up to two letters. A phone, emoji or empty becomes "#" so the avatar never comes out blank.
 *  NFKC turns stylized profile letters (𝓐, 𝐁) into normal letters. */
export function iniciais(nome: string): string {
  const palavras = nome
    .normalize('NFKC')
    .split(/\s+/)
    .map((p) => p.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter((p) => /\p{L}/u.test(p))
    .filter((p) => !TRATAMENTOS.has(p.toLocaleLowerCase('pt-BR')));
  if (palavras.length === 0) return '#';
  return palavras
    .slice(0, 2)
    .map((p) => (p.match(/\p{L}/u)?.[0] ?? '').toLocaleUpperCase('pt-BR'))
    .join('');
}

export function tipoPeloSlug(slug: string): 'grupo' | 'dm' {
  return slug.startsWith('dm-') ? 'dm' : 'grupo';
}

const MIN = 60_000;
const LIMITE_ATENCAO = 30 * MIN;
const LIMITE_URGENTE = 4 * 60 * MIN;

export type NivelEspera = 'neutro' | 'atencao' | 'urgente';

/** Wait ruler: neutral up to 30 min, amber up to 4 h, red afterwards. */
export function nivelEspera(ms: number): NivelEspera {
  if (!(ms >= LIMITE_ATENCAO)) return 'neutro';
  return ms <= LIMITE_URGENTE ? 'atencao' : 'urgente';
}

/** Number and unit separated: the number goes in mono and the unit in the text font. */
export function formatarEspera(ms: number): { valor: string; unidade: string }[] {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / MIN) : 0;
  if (total < 60) return [{ valor: String(total), unidade: 'min' }];
  if (total < 24 * 60) {
    return [
      { valor: String(Math.floor(total / 60)), unidade: 'h' },
      { valor: String(total % 60).padStart(2, '0'), unidade: 'm' },
    ];
  }
  return [
    { valor: String(Math.floor(total / (24 * 60))), unidade: 'd' },
    { valor: String(Math.floor((total % (24 * 60)) / 60)), unidade: 'h' },
  ];
}

/** How full the wait ring is: it fills up to 4 h. */
export function fracaoAnel(ms: number): number {
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.min(1, ms / LIMITE_URGENTE);
}

/**
 * Positions of the usage meter, in % of the track. The track goes up to 10% beyond the
 * larger of value and limit, so the limit mark never touches the end.
 * Up to the limit the bar is blue; what goes past it becomes the amber stretch.
 */
export function medidaDoUso(valor: number, limite: number): { cheio: number; excesso: number; marca: number } {
  const v = Number.isFinite(valor) && valor > 0 ? valor : 0;
  const l = Number.isFinite(limite) && limite > 0 ? limite : 0;
  const teto = Math.max(v, l) * 1.1;
  if (teto === 0) return { cheio: 0, excesso: 0, marca: 0 };
  return {
    cheio: (Math.min(v, l) / teto) * 100,
    excesso: v > l ? ((v - l) / teto) * 100 : 0,
    marca: (l / teto) * 100,
  };
}

/**
 * Activity mini-bars (one per day): the largest takes the full height, and a day
 * with no messages gets 2 px so the series has no gaps. With a daily limit,
 * a day that passes 15% of it is marked.
 */
export function barrasDaAtividade(
  valores: number[],
  { altura = 20, limiteDiario }: { altura?: number; limiteDiario?: number } = {},
): { altura: number; acima: boolean }[] {
  const limpos = valores.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const maior = Math.max(0, ...limpos);
  return limpos.map((v) => ({
    altura: Math.max(2, maior > 0 ? (v / maior) * altura : 0),
    acima: limiteDiario !== undefined && limiteDiario > 0 && v > limiteDiario * 1.15,
  }));
}
