import { describe, expect, it } from 'vitest';
import { tratamentoErrado } from './tratamento.js';

describe('tratamentoErrado', () => {
  it('catches tu/teu/tua/teus/tuas/ti/contigo, case-insensitively', () => {
    expect(tratamentoErrado('Tu viu o teu email? falo contigo depois')).toEqual([
      'Tu',
      'teu',
      'contigo',
    ]);
    expect(tratamentoErrado('mandei pra ti a tua senha')).toEqual(['ti', 'tua']);
  });
  it('does not catch "te", "tudo", "atual" nor "titulo"', () => {
    expect(tratamentoErrado('te mando tudo atual do titulo')).toEqual([]);
    expect(tratamentoErrado('vc quer que eu te avise?')).toEqual([]);
  });
});
