import { describe, expect, it } from 'vitest';
import { lerMinutos } from './minutos';

describe('lerMinutos', () => {
  it('accepts a positive integer, with or without surrounding space', () => {
    expect(lerMinutos('15')).toEqual({ ok: true, valor: 15 });
    expect(lerMinutos('  30 ')).toEqual({ ok: true, valor: 30 });
  });

  it('rounds a fraction like the server does', () => {
    expect(lerMinutos('2.6')).toEqual({ ok: true, valor: 3 });
    expect(lerMinutos('1.4')).toEqual({ ok: true, valor: 1 });
  });

  it('empty, zero, negative, less than 1 and text are refused', () => {
    for (const t of ['', '0', '-5', '0.6', 'abc', '2,5']) {
      expect(lerMinutos(t)).toEqual({ ok: false, erro: 'Enter a number of minutes greater than zero.' });
    }
  });

  it('with a ceiling, refuses what exceeds it and states the range', () => {
    expect(lerMinutos('10080', { max: 10080 })).toEqual({ ok: true, valor: 10080 });
    expect(lerMinutos('10081', { max: 10080 })).toEqual({ ok: false, erro: 'Use 1 to 10,080 minutes.' });
    expect(lerMinutos('0', { max: 10080 })).toEqual({ ok: false, erro: 'Use 1 to 10,080 minutes.' });
  });
});
