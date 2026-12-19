import { describe, expect, it } from 'vitest';
import { estadoExpediente, recadoPara, decidirAcao, type ExpedienteConfig } from './expediente';

const base: ExpedienteConfig = {
  ativo: true,
  timezone: 'America/Sao_Paulo',
  dias: {
    seg: ['09:00', '18:00'],
    ter: ['09:00', '18:00'],
    qua: ['09:00', '18:00'],
    qui: ['09:00', '18:00'],
    sex: ['09:00', '18:00'],
  },
  recado_dentro: 'Disponível',
  recado_fora: 'Fora do expediente',
};

// Helper: creates a Date from a São Paulo time (UTC-3, no daylight saving today).
// 2026-06-26 is a Friday.
function spt(iso: string): Date {
  // iso in the 'YYYY-MM-DDTHH:MM' format interpreted as Brasília time (UTC-3)
  return new Date(`${iso}:00-03:00`);
}

describe('estadoExpediente', () => {
  it('inside: Friday 10:00 on a business day with a 09-18 range', () => {
    expect(estadoExpediente(spt('2026-06-26T10:00'), base)).toBe('dentro');
  });

  it('outside: Friday 08:59 before opening', () => {
    expect(estadoExpediente(spt('2026-06-26T08:59'), base)).toBe('fora');
  });

  it('outside: Friday 18:00 at closing (the range is [opens, closes))', () => {
    expect(estadoExpediente(spt('2026-06-26T18:00'), base)).toBe('fora');
  });

  it('inside: Friday 17:59 still inside', () => {
    expect(estadoExpediente(spt('2026-06-26T17:59'), base)).toBe('dentro');
  });

  it('outside: Saturday all day (day absent from the config)', () => {
    // 2026-06-27 is a Saturday
    expect(estadoExpediente(spt('2026-06-27T12:00'), base)).toBe('fora');
  });

  it('respects the config timezone: the same UTC instant changes state depending on the TZ', () => {
    // 2026-06-26T11:30Z = 08:30 in São Paulo (outside) but 11:30 in Lisbon (inside, if the TZ were Europe/Lisbon)
    const instante = new Date('2026-06-26T11:30:00Z');
    expect(estadoExpediente(instante, base)).toBe('fora'); // 08:30 BRT
    expect(estadoExpediente(instante, { ...base, timezone: 'Europe/Lisbon' })).toBe('dentro'); // 12:30 WEST
  });

  it('empty range [] on the day = outside all day', () => {
    const cfg: ExpedienteConfig = { ...base, dias: { ...base.dias, sex: undefined } };
    expect(estadoExpediente(spt('2026-06-26T10:00'), cfg)).toBe('fora');
  });
});

describe('recadoPara', () => {
  it('inside → recado_dentro', () => {
    expect(recadoPara('dentro', base)).toBe('Disponível');
  });
  it('outside → recado_fora', () => {
    expect(recadoPara('fora', base)).toBe('Fora do expediente');
  });
});

describe('decidirAcao', () => {
  it('does not apply when ativo:false (even with a transition)', () => {
    const cfg = { ...base, ativo: false };
    const a = decidirAcao(spt('2026-06-26T10:00'), cfg, 'fora');
    expect(a.aplicar).toBe(false);
  });

  it('applies on the outside→inside transition', () => {
    const a = decidirAcao(spt('2026-06-26T10:00'), base, 'fora');
    expect(a).toEqual({ aplicar: true, estado: 'dentro', recado: base.recado_dentro });
  });

  it('applies on the inside→outside transition', () => {
    const a = decidirAcao(spt('2026-06-26T19:00'), base, 'dentro');
    expect(a).toEqual({ aplicar: true, estado: 'fora', recado: base.recado_fora });
  });

  it('does NOT reapply when the state did not change (inside==inside), anti-spam', () => {
    const a = decidirAcao(spt('2026-06-26T10:00'), base, 'dentro');
    expect(a.aplicar).toBe(false);
    expect(a.estado).toBe('dentro');
  });

  it('first boot (last=null) applies the current state', () => {
    const a = decidirAcao(spt('2026-06-26T10:00'), base, null);
    expect(a.aplicar).toBe(true);
    expect(a.estado).toBe('dentro');
  });
});
