import { describe, expect, it } from 'vitest';
import { secaoAtiva } from './secao-ativa';

const secoes = [
  { id: 'conexao', topo: 0 },
  { id: 'grupos', topo: 400 },
  { id: 'radar', topo: 900 },
];
const vista = (topo: number) => ({ topo, altura: 600, total: 2000 });

describe('secaoAtiva', () => {
  it('with no sections, none active', () => {
    expect(secaoAtiva([], vista(0))).toBeNull();
  });

  it('at the top of the page, the first', () => {
    expect(secaoAtiva(secoes, vista(0))).toBe('conexao');
  });

  it('the section becomes active when its top crosses the reading line (120 px)', () => {
    expect(secaoAtiva(secoes, vista(279))).toBe('conexao');
    expect(secaoAtiva(secoes, vista(280))).toBe('grupos');
    expect(secaoAtiva(secoes, vista(850))).toBe('radar');
  });

  it('at the end of scrolling (with 2 px slack), the last one, even when too low to reach the line', () => {
    const curtas = [...secoes, { id: 'time', topo: 1900 }];
    expect(secaoAtiva(curtas, vista(1397))).toBe('radar');
    expect(secaoAtiva(curtas, vista(1398))).toBe('time');
    expect(secaoAtiva(curtas, vista(1400))).toBe('time');
  });

  it('a page that does not scroll stays on the first', () => {
    expect(secaoAtiva(secoes, { topo: 0, altura: 2000, total: 2000 })).toBe('conexao');
  });

  it('the order of entry does not matter', () => {
    expect(secaoAtiva([secoes[2], secoes[0], secoes[1]], vista(500))).toBe('grupos');
  });

  it('a linha de leitura pode mudar', () => {
    expect(secaoAtiva(secoes, vista(300), 50)).toBe('conexao');
    expect(secaoAtiva(secoes, vista(350), 50)).toBe('grupos');
  });
});
