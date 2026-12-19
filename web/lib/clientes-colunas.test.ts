import { describe, expect, it } from 'vitest';
import { COLUNAS, alternarColuna, classeDaColuna, colunaVisivel, colunasDoHtml } from './clientes-colunas';

const col = (id: string) => COLUNAS.find((c) => c.id === id)!;

describe('colunas da tabela de clientes', () => {
  it('default: main ones always, extras only on a wide screen, preview and note hidden', () => {
    expect(colunaVisivel(col('contrato'), null, false)).toBe(true);
    expect(colunaVisivel(col('renovacao'), null, false)).toBe(false);
    expect(colunaVisivel(col('renovacao'), null, true)).toBe(true);
    expect(colunaVisivel(col('nota'), null, true)).toBe(false);
  });

  it('by default, the extras go to the HTML with the class that hides them on a smaller screen', () => {
    const ids = colunasDoHtml(null).map((c) => c.id);
    expect(ids).toContain('renovacao');
    expect(ids).not.toContain('nota');
    expect(classeDaColuna(col('renovacao'), null)).toBe('max-[1599px]:hidden');
    expect(classeDaColuna(col('contrato'), null)).toBe('');
  });

  it('an explicit choice applies at any width and removes the class', () => {
    const escolha = { renovacao: true, tipo: false, nota: true };
    expect(colunaVisivel(col('renovacao'), escolha, false)).toBe(true);
    expect(classeDaColuna(col('renovacao'), escolha)).toBe('');
    const ids = colunasDoHtml(escolha).map((c) => c.id);
    expect(ids).toContain('nota');
    expect(ids).not.toContain('tipo');
  });

  it('toggling takes part of what is on screen and changes only the clicked column', () => {
    const depois = alternarColuna(null, 'tipo', false);
    expect(depois.tipo).toBe(false);
    // the rest stays as it was on the narrow screen: extras hidden, main ones shown
    expect(depois.renovacao).toBe(false);
    expect(depois.contrato).toBe(true);
    expect(alternarColuna(depois, 'tipo', false).tipo).toBe(true);
    expect(alternarColuna(null, 'renovacao', true).renovacao).toBe(false);
  });
});
