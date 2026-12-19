import { describe, expect, it } from 'vitest';
import { juntar } from './juntar-despacho.mjs';

describe('juntar', () => {
  it('flattens the items, filling in the file\'s slug and client', () => {
    const r = juntar([
      { slug: 'a', cliente: 'A', itens: [{ tipo: 'info', titulo: 'x', acao: 'nenhuma' }] },
      { slug: 'b', cliente: 'B', itens: [{ tipo: 'pergunta', titulo: 'y', texto: 't', acao: 'enviar', slug: 'b' }] },
    ]);
    expect(r.itens).toEqual([
      { tipo: 'info', titulo: 'x', acao: 'nenhuma', slug: 'a', cliente: 'A' },
      { tipo: 'pergunta', titulo: 'y', texto: 't', acao: 'enviar', slug: 'b', cliente: 'B' },
    ]);
  });
  it('ignores a file with no slug and items that are not objects', () => {
    const r = juntar([{ cliente: 'X', itens: [{ tipo: 'info', titulo: 'x' }] }, { slug: 'c', cliente: 'C', itens: ['lixo', null] }]);
    expect(r.itens).toEqual([]);
  });
});
