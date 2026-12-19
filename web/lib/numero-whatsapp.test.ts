import { describe, expect, it } from 'vitest';
import { analisarNumero, formatarTelefone } from './numero-whatsapp';

describe('formatarTelefone', () => {
  it('Brazilian mobile, with the ninth digit', () => {
    expect(formatarTelefone('5511987654321')).toBe('+55 11 98765-4321');
  });

  it('Brazilian landline or old mobile, without the ninth digit', () => {
    expect(formatarTelefone('551132654321')).toBe('+55 11 3265-4321');
  });

  it('another country keeps only the + in front', () => {
    expect(formatarTelefone('14155550100')).toBe('+14155550100');
    expect(formatarTelefone('351912345678')).toBe('+351912345678');
  });

  it('ignores space, parenthesis, hyphen and +', () => {
    expect(formatarTelefone('+55 (11) 98765-4321')).toBe('+55 11 98765-4321');
  });

  it('no digit at all returns empty', () => {
    expect(formatarTelefone('')).toBe('');
    expect(formatarTelefone('abc')).toBe('');
  });
});

describe('analisarNumero', () => {
  it('a number with a country code becomes jid, DM slug and display', () => {
    expect(analisarNumero('+55 11 98765-4321')).toEqual({
      valido: true,
      digitos: '5511987654321',
      jid: '5511987654321@s.whatsapp.net',
      slug: 'dm-5511987654321',
      exibicao: '+55 11 98765-4321',
      aviso: null,
    });
  });

  it('an empty field is invalid, but without an error message', () => {
    expect(analisarNumero('   ')).toEqual({ valido: false, digitos: '', erro: null });
  });

  it('fewer than 8 digits asks for the full number', () => {
    const r = analisarNumero('1234567');
    expect(r.valido).toBe(false);
    expect(r.valido ? null : r.erro).toMatch(/8 digits/);
  });

  it('8 digits is the minimum accepted', () => {
    expect(analisarNumero('12345678').valido).toBe(true);
  });

  it('more than 15 digits is not a phone number', () => {
    const r = analisarNumero('1234567890123456');
    expect(r.valido).toBe(false);
    expect(r.valido ? null : r.erro).toMatch(/15 digits/);
  });

  it('15 digits still passes', () => {
    expect(analisarNumero('123456789012345').valido).toBe(true);
  });

  it('a Brazilian mobile typed without the 55 passes, with a country code notice', () => {
    const r = analisarNumero('(11) 98765-4321');
    expect(r.valido).toBe(true);
    expect(r.valido ? r.aviso : null).toMatch(/55/);
  });

  it('a Brazilian landline typed without the 55 also gets the notice', () => {
    const r = analisarNumero('11 3265-4321');
    expect(r.valido ? r.aviso : null).toMatch(/55/);
  });

  it('with the 55 there is no notice', () => {
    expect(analisarNumero('5511987654321')).toMatchObject({ valido: true, aviso: null });
  });

  it('another country with a country code gets no notice', () => {
    expect(analisarNumero('+1 415 555 0100')).toMatchObject({ valido: true, aviso: null });
  });
});
