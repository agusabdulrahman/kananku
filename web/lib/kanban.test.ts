import { describe, expect, it } from 'vitest';
import {
  colunaDoCartao,
  criarColuna,
  estadoInicial,
  excluirColuna,
  type KanbanState,
  moverCartao,
  renomearColuna,
  salvarComRollback,
} from './kanban';

function base(): KanbanState {
  return {
    colunas: [
      { id: 'c1', nome: 'Entrada' },
      { id: 'c2', nome: 'Importante' },
    ],
    cartoes: { 'grupo-a': 'c2' },
  };
}

describe('kanban', () => {
  it('estadoInicial is born with the Entrada column', () => {
    const s = estadoInicial();
    expect(s.colunas.length).toBe(1);
    expect(s.colunas[0]?.nome).toBe('Entrada');
  });

  it('a card with no assignment falls into the first column', () => {
    const s = base();
    expect(colunaDoCartao(s, 'grupo-novo')).toBe('c1');
    expect(colunaDoCartao(s, 'grupo-a')).toBe('c2');
  });

  it('a card assigned to a column that no longer exists falls into the first', () => {
    const s = base();
    s.cartoes['orfao'] = 'c-apagada';
    expect(colunaDoCartao(s, 'orfao')).toBe('c1');
  });

  it('moverCartao assigns and moving to the first column clears the assignment', () => {
    let s = base();
    s = moverCartao(s, 'grupo-b', 'c2');
    expect(s.cartoes['grupo-b']).toBe('c2');
    s = moverCartao(s, 'grupo-b', 'c1');
    expect(s.cartoes['grupo-b']).toBeUndefined();
  });

  it('criarColuna generates a unique id and preserves the existing ones', () => {
    const s = criarColuna(base(), 'Follow-up');
    expect(s.colunas.map((c) => c.nome)).toEqual(['Entrada', 'Importante', 'Follow-up']);
    const ids = new Set(s.colunas.map((c) => c.id));
    expect(ids.size).toBe(3);
  });

  it('renomearColuna changes only the name; empty is ignored', () => {
    let s = renomearColuna(base(), 'c2', 'VIP');
    expect(s.colunas[1]?.nome).toBe('VIP');
    s = renomearColuna(s, 'c2', '   ');
    expect(s.colunas[1]?.nome).toBe('VIP');
  });

  it('excluirColuna returns the cards to the first and does not delete the last', () => {
    let s = excluirColuna(base(), 'c2');
    expect(s.colunas.length).toBe(1);
    expect(s.cartoes['grupo-a']).toBeUndefined(); // voltou pra Entrada (default)
    s = excluirColuna(s, 'c1');
    expect(s.colunas.length).toBe(1); // the last column does not leave
  });
});

describe('salvarComRollback', () => {
  it('goes back to the previous state when saving fails', async () => {
    const anterior = estadoInicial();
    const r = await salvarComRollback(anterior, async () => null);
    expect(r.ok).toBe(false);
    expect(r.state).toBe(anterior);
  });
});
