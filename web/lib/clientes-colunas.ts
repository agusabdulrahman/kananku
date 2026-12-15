/**
 * Columns of the clients table and what the Columns menu turns on or off. The
 * Cliente column is fixed and left out: it cannot be hidden. Pure, for the browser.
 */
import type { ChaveOrdem } from './clientes-tabela';

export type ColunaId =
  | 'tipo'
  | 'etiquetas'
  | 'contrato'
  | 'uso'
  | 'atividade'
  | 'entregas'
  | 'esperando'
  | 'ultima'
  | 'renovacao'
  | 'msgsEntrega'
  | 'valorEntrega'
  | 'equipe'
  | 'previa'
  | 'nota';

export interface DefColuna {
  id: ColunaId;
  /** Full name, in the Columns menu and in the header title. */
  rotulo: string;
  /** Shorter header, so the table fits on the screen. */
  cabecalho?: string;
  /** "largo": appears on its own only on screens of 1600 px or more; "oculta": only when turned on in Columns. */
  padrao: 'sempre' | 'largo' | 'oculta';
  direita?: boolean;
  ordem?: ChaveOrdem;
}

export const COLUNAS: DefColuna[] = [
  { id: 'tipo', rotulo: 'Tipo', padrao: 'sempre' },
  { id: 'etiquetas', rotulo: 'Etiquetas', padrao: 'sempre' },
  { id: 'contrato', rotulo: 'Contrato', padrao: 'sempre', ordem: 'contrato' },
  { id: 'uso', rotulo: 'Uso do contrato', padrao: 'sempre', ordem: 'uso' },
  { id: 'atividade', rotulo: 'Atividade, 30 dias', padrao: 'sempre', ordem: 'atividade' },
  { id: 'entregas', rotulo: 'Entregas em 30 dias', cabecalho: 'Entregas', padrao: 'sempre', direita: true, ordem: 'entregas' },
  { id: 'esperando', rotulo: 'Esperando', padrao: 'sempre', direita: true, ordem: 'espera' },
  { id: 'ultima', rotulo: 'Última msg', padrao: 'sempre', direita: true, ordem: 'ultima' },
  { id: 'renovacao', rotulo: 'Renovação', padrao: 'largo' },
  { id: 'msgsEntrega', rotulo: 'Msgs por entrega', padrao: 'largo', direita: true },
  { id: 'valorEntrega', rotulo: 'Valor por entrega', padrao: 'largo', direita: true },
  { id: 'equipe', rotulo: 'Equipe', padrao: 'largo' },
  { id: 'previa', rotulo: 'Última mensagem', padrao: 'oculta' },
  { id: 'nota', rotulo: 'Nota', padrao: 'oculta' },
];

/** Choice made in the Columns menu; null = each column default. */
export type EscolhaColunas = Partial<Record<ColunaId, boolean>> | null;

export function colunaVisivel(c: DefColuna, escolha: EscolhaColunas, telaLarga: boolean): boolean {
  if (escolha && escolha[c.id] !== undefined) return Boolean(escolha[c.id]);
  return c.padrao === 'sempre' || (c.padrao === 'largo' && telaLarga);
}

/** With no choice, the "largo" column disappears only through CSS: the server HTML and the browser one match. */
export function classeDaColuna(c: DefColuna, escolha: EscolhaColunas): string {
  return c.padrao === 'largo' && (!escolha || escolha[c.id] === undefined) ? 'max-[1599px]:hidden' : '';
}

/** Columns that go into the HTML: the default "largo" ones go in and the class hides them on a smaller screen. */
export function colunasDoHtml(escolha: EscolhaColunas): DefColuna[] {
  return COLUNAS.filter((c) => (escolha && escolha[c.id] !== undefined ? escolha[c.id] : c.padrao !== 'oculta'));
}

/**
 * Turns a column on or off from what is on screen right now: the first choice
 * pins all the columns as they are, so nothing moves apart from the clicked one.
 */
export function alternarColuna(
  escolha: EscolhaColunas,
  id: ColunaId,
  telaLarga: boolean,
): Partial<Record<ColunaId, boolean>> {
  const atual: Partial<Record<ColunaId, boolean>> = {};
  for (const c of COLUNAS) atual[c.id] = colunaVisivel(c, escolha, telaLarga);
  return { ...atual, [id]: !atual[id] };
}
