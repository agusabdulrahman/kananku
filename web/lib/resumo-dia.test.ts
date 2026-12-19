import { describe, expect, it } from 'vitest';
import { diaBrtDaMensagem, mensagensDoDiaBrt, validarDataDia } from './resumo-dia';

describe('resumo_do_dia: day in Brasília', () => {
  it('a message at 23:00 BRT (02:00 UTC the next day) belongs to the BRT day', () => {
    // 2026-12-07 23:00 BRT = 2026-12-08 02:00 UTC
    expect(diaBrtDaMensagem('2026-12-08T02:00:00.000Z')).toBe('2026-12-07');
  });

  it('filters the day by the Brasília calendar, not UTC', () => {
    const msgs = [
      { timestamp: '2026-12-07T02:59:00.000Z', id: 'antes' }, // 06/12 23:59 BRT
      { timestamp: '2026-12-07T03:00:00.000Z', id: 'inicio' }, // 07/12 00:00 BRT
      { timestamp: '2026-12-08T01:30:00.000Z', id: 'fim' }, // 07/12 22:30 BRT
      { timestamp: '2026-12-08T02:00:00.000Z', id: 'depois' }, // 07/12 23:00 BRT
      { timestamp: '2026-12-08T03:00:00.000Z', id: 'seguinte' }, // 08/12 00:00 BRT
    ];
    expect(mensagensDoDiaBrt(msgs, '2026-12-07').map((m) => m.id)).toEqual(['inicio', 'fim', 'depois']);
  });
});

describe('resumo_do_dia: date validation', () => {
  it('accepts a real YYYY-MM-DD', () => {
    expect(validarDataDia('2026-12-07')).toBe('2026-12-07');
  });

  it('rejects free text with a clear message', () => {
    expect(() => validarDataDia('ontem')).toThrow('invalid date "ontem": use YYYY-MM-DD');
  });

  it('rejects a wrong format and a nonexistent date', () => {
    expect(() => validarDataDia('07/12/2026')).toThrow('use YYYY-MM-DD');
    expect(() => validarDataDia('2026-02-30')).toThrow('use YYYY-MM-DD');
  });
});
