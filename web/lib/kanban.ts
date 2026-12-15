
/**
 * Kanban of /clientes: columns 100% owned by the operator, card = chat.
 * Assignment by exception: a card with no entry in `cartoes` belongs to the
 * FIRST column — a new chat enters the board with no write at all.
 */

export interface KanbanColuna {
  id: string;
  nome: string;
  /** Column collapsed in the UI (e.g.: "Oculto"). */
  recolhida?: boolean;
}

export interface KanbanState {
  colunas: KanbanColuna[];
  /** slug -> column id. Absent = first column. */
  cartoes: Record<string, string>;
}

export function estadoInicial(): KanbanState {
  return { colunas: [{ id: novoId(), nome: 'Entrada' }], cartoes: {} };
}

function novoId(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function colunaDoCartao(state: KanbanState, slug: string): string {
  const atribuida = state.cartoes[slug];
  const primeira = state.colunas[0]?.id ?? '';
  if (!atribuida) return primeira;
  return state.colunas.some((c) => c.id === atribuida) ? atribuida : primeira;
}

export function moverCartao(state: KanbanState, slug: string, colunaId: string): KanbanState {
  const cartoes = { ...state.cartoes };
  // The first column is the default — with no entry, the file does not accumulate junk.
  if (colunaId === state.colunas[0]?.id) delete cartoes[slug];
  else cartoes[slug] = colunaId;
  return { ...state, cartoes };
}

export function criarColuna(state: KanbanState, nome: string): KanbanState {
  const limpo = nome.trim();
  if (!limpo) return state;
  return { ...state, colunas: [...state.colunas, { id: novoId(), nome: limpo }] };
}

export function renomearColuna(state: KanbanState, id: string, nome: string): KanbanState {
  const limpo = nome.trim();
  if (!limpo) return state;
  return {
    ...state,
    colunas: state.colunas.map((c) => (c.id === id ? { ...c, nome: limpo } : c)),
  };
}

export function recolherColuna(state: KanbanState, id: string, recolhida: boolean): KanbanState {
  return {
    ...state,
    colunas: state.colunas.map((c) => (c.id === id ? { ...c, recolhida } : c)),
  };
}

export function excluirColuna(state: KanbanState, id: string): KanbanState {
  if (state.colunas.length <= 1) return state; // there is always one column left
  const colunas = state.colunas.filter((c) => c.id !== id);
  // Cards of the deleted column go back to the default (the first remaining).
  const cartoes = Object.fromEntries(
    Object.entries(state.cartoes).filter(([, col]) => col !== id),
  );
  return { colunas, cartoes };
}

/**
 * Saves an optimistic state. If the save fails (null), returns the previous
 * state so the card goes back to its original column.
 */
export async function salvarComRollback(
  anterior: KanbanState,
  salvar: () => Promise<KanbanState | null>,
): Promise<{ state: KanbanState; ok: boolean }> {
  const real = await salvar();
  return real ? { state: real, ok: true } : { state: anterior, ok: false };
}
