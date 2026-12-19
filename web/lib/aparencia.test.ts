import { describe, expect, it } from 'vitest';
import {
  MATIZES,
  barrasDaAtividade,
  medidaDoUso,
  corDoMatiz,
  formatarEspera,
  fracaoAnel,
  iniciais,
  matizDaEtiqueta,
  matizDoNome,
  nivelEspera,
  tipoPeloSlug,
} from './aparencia';

const MIN = 60_000;
const H = 60 * MIN;

describe('matizDoNome', () => {
  it('is stable for the same name', () => {
    expect(matizDoNome('Clínica Ébano')).toBe(matizDoNome('Clínica Ébano'));
  });
  it('ignores case and surrounding spaces', () => {
    expect(matizDoNome('  norte logística ')).toBe(matizDoNome('Norte Logística'));
  });
  it('spreads different names across several hues', () => {
    const nomes = Array.from({ length: 60 }, (_, i) => `Cliente ${i}`);
    expect(new Set(nomes.map(matizDoNome)).size).toBeGreaterThanOrEqual(7);
  });
  it('always returns a known hue, including for empty', () => {
    expect(MATIZES).toContain(matizDoNome(''));
  });
});

describe('corDoMatiz', () => {
  it('points to the hue token', () => {
    expect(corDoMatiz('teal')).toBe('var(--color-hue-teal)');
  });
});

describe('matizDaEtiqueta', () => {
  it('uses the fixed color of known labels, ignoring case', () => {
    expect(matizDaEtiqueta('Bug')).toBe('red');
    expect(matizDaEtiqueta('contrato')).toBe('indigo');
    expect(matizDaEtiqueta('Proposta')).toBe('amber');
    expect(matizDaEtiqueta('Lead')).toBe('violet');
    expect(matizDaEtiqueta('Parceiro')).toBe('teal');
  });
  it('a new label falls into a hue by name', () => {
    expect(matizDaEtiqueta('Urgente')).toBe(matizDoNome('Urgente'));
  });
});

describe('iniciais', () => {
  it('takes the first letter of the first two words', () => {
    expect(iniciais('Norte Logística')).toBe('NL');
    expect(iniciais('Hotel Serra Azul')).toBe('HS');
  });
  it('keeps accents and capitals', () => {
    expect(iniciais('ótica élan')).toBe('ÓÉ');
  });
  it('ignores & and punctuation', () => {
    expect(iniciais('Pixel & Co.')).toBe('PC');
  });
  it('ignores titles such as Dr. and Mrs.', () => {
    expect(iniciais('Dr. Paulo')).toBe('P');
    expect(iniciais('Sra. Ana Lima')).toBe('AL');
  });
  it('a single word gives one letter', () => {
    expect(iniciais('Juliana')).toBe('J');
  });
  it('ignores emoji', () => {
    expect(iniciais('🚀 Rocket Team')).toBe('RT');
  });
  it('letras estilizadas de perfil viram letras normais', () => {
    expect(iniciais('𝓐𝓷𝓪 Lima')).toBe('AL');
    expect(iniciais('𝐁𝐞𝐭𝐨 𝐒𝐢𝐥𝐯𝐚')).toBe('BS');
  });
  it('phone number, emoji only or empty becomes #', () => {
    expect(iniciais('+55 11 99999-0000')).toBe('#');
    expect(iniciais('🎉🎉')).toBe('#');
    expect(iniciais('')).toBe('#');
    expect(iniciais('   ')).toBe('#');
  });
});

describe('tipoPeloSlug', () => {
  it('dm- is a direct conversation, the rest is a group', () => {
    expect(tipoPeloSlug('dm-5511999990000')).toBe('dm');
    expect(tipoPeloSlug('clinica-ebano')).toBe('grupo');
  });
});

describe('nivelEspera', () => {
  it('neutro abaixo de 30 min', () => {
    expect(nivelEspera(0)).toBe('neutro');
    expect(nivelEspera(29 * MIN + 59_000)).toBe('neutro');
  });
  it('attention from 30 min up to and including 4 h', () => {
    expect(nivelEspera(30 * MIN)).toBe('atencao');
    expect(nivelEspera(3 * H + 59 * MIN + 59_000)).toBe('atencao');
    expect(nivelEspera(4 * H)).toBe('atencao');
  });
  it('urgente acima de 4 h', () => {
    expect(nivelEspera(4 * H + 1000)).toBe('urgente');
    expect(nivelEspera(30 * H)).toBe('urgente');
  });
  it('invalid or negative value is neutral', () => {
    expect(nivelEspera(Number.NaN)).toBe('neutro');
    expect(nivelEspera(-5000)).toBe('neutro');
  });
});

describe('formatarEspera', () => {
  it('minutos abaixo de 1 h', () => {
    expect(formatarEspera(48 * MIN)).toEqual([{ valor: '48', unidade: 'min' }]);
    expect(formatarEspera(20_000)).toEqual([{ valor: '0', unidade: 'min' }]);
  });
  it('hours and minutes with two digits', () => {
    expect(formatarEspera(5 * H + 12 * MIN)).toEqual([
      { valor: '5', unidade: 'h' },
      { valor: '12', unidade: 'm' },
    ]);
    expect(formatarEspera(1 * H + 5 * MIN)).toEqual([
      { valor: '1', unidade: 'h' },
      { valor: '05', unidade: 'm' },
    ]);
  });
  it('days and hours from 24 h', () => {
    expect(formatarEspera(24 * H + 20 * MIN)).toEqual([
      { valor: '1', unidade: 'd' },
      { valor: '0', unidade: 'h' },
    ]);
    expect(formatarEspera(50 * H)).toEqual([
      { valor: '2', unidade: 'd' },
      { valor: '2', unidade: 'h' },
    ]);
  });
  it('negative or invalid becomes 0 min', () => {
    expect(formatarEspera(-1)).toEqual([{ valor: '0', unidade: 'min' }]);
    expect(formatarEspera(Number.NaN)).toEqual([{ valor: '0', unidade: 'min' }]);
  });
});

describe('fracaoAnel', () => {
  it('fills linearly up to 4 h and stops at 1', () => {
    expect(fracaoAnel(0)).toBe(0);
    expect(fracaoAnel(2 * H)).toBe(0.5);
    expect(fracaoAnel(4 * H)).toBe(1);
    expect(fracaoAnel(10 * H)).toBe(1);
  });
  it('negative or invalid is 0', () => {
    expect(fracaoAnel(-1)).toBe(0);
    expect(fracaoAnel(Number.NaN)).toBe(0);
  });
});

describe('medidaDoUso', () => {
  it('within the limit: bar up to the value and a mark at the limit, with 10% slack', () => {
    const m = medidaDoUso(142, 150);
    expect(m.cheio).toBeCloseTo((142 / 165) * 100);
    expect(m.excesso).toBe(0);
    expect(m.marca).toBeCloseTo((150 / 165) * 100);
  });
  it('above the limit: blue up to the limit and amber from the limit to the value', () => {
    const m = medidaDoUso(412, 300);
    const teto = 412 * 1.1;
    expect(m.cheio).toBeCloseTo((300 / teto) * 100);
    expect(m.excesso).toBeCloseTo((112 / teto) * 100);
    expect(m.marca).toBeCloseTo(m.cheio);
  });
  it('zero over zero does not divide by zero', () => {
    expect(medidaDoUso(0, 0)).toEqual({ cheio: 0, excesso: 0, marca: 0 });
  });
  it('negative or invalid value counts as zero', () => {
    expect(medidaDoUso(-5, 100).cheio).toBe(0);
    expect(medidaDoUso(Number.NaN, 100).cheio).toBe(0);
  });
});

describe('barrasDaAtividade', () => {
  it('the tallest bar takes the full height and the rest is proportional', () => {
    const b = barrasDaAtividade([0, 5, 10], { altura: 20 });
    expect(b.map((x) => x.altura)).toEqual([2, 10, 20]);
  });
  it('a day with no messages still shows at the 2 px minimum', () => {
    expect(barrasDaAtividade([0, 0], { altura: 20 }).map((x) => x.altura)).toEqual([2, 2]);
  });
  it('marks above whoever passes 15% of the daily limit', () => {
    const b = barrasDaAtividade([10, 11.5, 11.6], { altura: 20, limiteDiario: 10 });
    expect(b.map((x) => x.acima)).toEqual([false, false, true]);
  });
  it('with no daily limit no bar is above', () => {
    expect(barrasDaAtividade([1, 999]).every((x) => !x.acima)).toBe(true);
  });
});
