import { describe, expect, it } from 'vitest';
import { arcosDaRosca, escalaDoEixo, nivelDoCalor, rotuloDoDia, rotulosDoEixo } from './graficos';

describe('escalaDoEixo', () => {
  it('round step (1, 2 or 5 times a power of 10) and a top that is a multiple of it', () => {
    expect(escalaDoEixo(230)).toEqual({ passo: 50, topo: 250 });
    expect(escalaDoEixo(7)).toEqual({ passo: 2, topo: 8 });
    expect(escalaDoEixo(1000)).toEqual({ passo: 200, topo: 1000 });
  });
  it('a count has no fractional step, and with no data the axis still has height', () => {
    expect(escalaDoEixo(1)).toEqual({ passo: 1, topo: 1 });
    expect(escalaDoEixo(0)).toEqual({ passo: 1, topo: 4 });
  });
});

describe('rotulos de data', () => {
  it('"8 set" a partir do dia', () => {
    expect(rotuloDoDia('2026-09-08')).toBe('Sep 8');
    expect(rotuloDoDia('2026-10-06', true)).toBe('Tue, Oct 6');
  });
  it('anchored on the last day: every day on 7, weekly on 30, every three weeks on 90', () => {
    const dias = (n: number) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 8, 7 + i)).toISOString().slice(0, 10));
    expect(rotulosDoEixo(dias(7)).map((r) => r.i)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(rotulosDoEixo(dias(30)).map((r) => [r.i, r.texto])).toEqual([
      [1, 'Sep 8'],
      [8, 'Sep 15'],
      [15, 'Sep 22'],
      [22, 'Sep 29'],
      [29, 'Oct 6'],
    ]);
    expect(rotulosDoEixo(dias(90)).map((r) => r.i)).toEqual([5, 26, 47, 68, 89]);
  });
});

describe('arcosDaRosca', () => {
  it('each slice becomes a dash and an offset on the outline, with a gap between them', () => {
    const c = 2 * Math.PI * 60;
    const a = arcosDaRosca([3, 1], 60, 3);
    expect(a[0]?.traco).toBeCloseTo(c * 0.75 - 3);
    expect(a[0]?.deslocamento).toBeCloseTo(0);
    expect(a[1]?.traco).toBeCloseTo(c * 0.25 - 3);
    expect(a[1]?.deslocamento).toBeCloseTo(-c * 0.75);
  });
  it('an empty slice disappears and a single slice closes the circle with no gap', () => {
    const c = 2 * Math.PI * 60;
    const a = arcosDaRosca([0, 5], 60, 3);
    expect(a[0]).toBeNull();
    expect(a[1]?.traco).toBeCloseTo(c);
    expect(arcosDaRosca([0, 0], 60, 3)).toEqual([null, null]);
  });
});

describe('nivelDoCalor', () => {
  it('zero is empty; the rest goes from 1 to 5 relative to the largest', () => {
    expect(nivelDoCalor(0, 10)).toBe(0);
    expect(nivelDoCalor(1, 100)).toBe(1);
    expect(nivelDoCalor(30, 100)).toBe(2);
    expect(nivelDoCalor(50, 100)).toBe(3);
    expect(nivelDoCalor(70, 100)).toBe(4);
    expect(nivelDoCalor(100, 100)).toBe(5);
  });
});
