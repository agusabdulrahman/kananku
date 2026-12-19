import { describe, expect, it } from 'vitest';
import { emailsDoDono, ehEmailDoDono, emailValido, pedidoDoProprioSite } from './login-externo';

describe('emailsDoDono', () => {
  it('reads the comma- or space-separated list, in lowercase', () => {
    expect(emailsDoDono({ PANEL_OWNER_EMAILS: ' Dono@Exemplo.com, outro@exemplo.com  terceiro@x.io ' })).toEqual([
      'dono@exemplo.com',
      'outro@exemplo.com',
      'terceiro@x.io',
    ]);
  });
  it('without the variable or with garbage, nobody gets in by email', () => {
    expect(emailsDoDono({})).toEqual([]);
    expect(emailsDoDono({ PANEL_OWNER_EMAILS: ' , nao-e-email ' })).toEqual([]);
  });
});

describe('ehEmailDoDono', () => {
  const env = { PANEL_OWNER_EMAILS: 'dono@exemplo.com' };
  it('compares ignoring case and spaces', () => {
    expect(ehEmailDoDono(' DONO@exemplo.com ', env)).toBe(true);
    expect(ehEmailDoDono('dono@exemplo.com.br', env)).toBe(false);
    expect(ehEmailDoDono('', env)).toBe(false);
  });
});

describe('emailValido', () => {
  it('accepts an ordinary address and refuses the rest', () => {
    expect(emailValido('a.b+c@d.co')).toBe(true);
    expect(emailValido('sem-arroba')).toBe(false);
    expect(emailValido('a@b')).toBe(false);
    expect(emailValido(`${'x'.repeat(250)}@a.com`)).toBe(false);
  });
});

describe('pedidoDoProprioSite', () => {
  const h = (o: Record<string, string>) => new Headers(o);
  it('accepts the screen\'s own JSON', () => {
    expect(pedidoDoProprioSite(h({ 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }))).toBe(true);
    expect(pedidoDoProprioSite(h({ 'content-type': 'application/json; charset=utf-8' }))).toBe(true);
  });
  it('refuses a form or text coming from another site', () => {
    expect(pedidoDoProprioSite(h({ 'content-type': 'text/plain' }))).toBe(false);
    expect(pedidoDoProprioSite(h({ 'content-type': 'application/x-www-form-urlencoded' }))).toBe(false);
    expect(pedidoDoProprioSite(h({ 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' }))).toBe(false);
    expect(pedidoDoProprioSite(h({ 'content-type': 'application/json', 'sec-fetch-site': 'same-site' }))).toBe(false);
    expect(pedidoDoProprioSite(h({}))).toBe(false);
  });
});
