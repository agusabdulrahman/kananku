import { describe, expect, it } from 'vitest';
import { erroDaVolta, mascararEmail, saudacaoDoMomento, textoDoErro } from './login-tela';

/** Brasília time (UTC-3, no daylight saving) on any day. */
const brt = (h: number, m = 0) => new Date(Date.UTC(2026, 9, 12, h + 3, m));

describe('saudacaoDoMomento', () => {
  it('good morning from 5 am to noon', () => {
    expect(saudacaoDoMomento(brt(5))).toBe('Good morning');
    expect(saudacaoDoMomento(brt(11, 59))).toBe('Good morning');
  });
  it('good afternoon from noon to 6 pm', () => {
    expect(saudacaoDoMomento(brt(12))).toBe('Good afternoon');
    expect(saudacaoDoMomento(brt(17, 59))).toBe('Good afternoon');
  });
  it('good evening from 6 pm to 5 am, including after midnight', () => {
    expect(saudacaoDoMomento(brt(18))).toBe('Good evening');
    expect(saudacaoDoMomento(brt(23, 30))).toBe('Good evening');
    expect(saudacaoDoMomento(brt(2))).toBe('Good evening');
    expect(saudacaoDoMomento(brt(4, 59))).toBe('Good evening');
  });
  it('uses Brasília time, not the server\'s', () => {
    // 2 pm in UTC is 11 am in Brasília.
    expect(saudacaoDoMomento(new Date(Date.UTC(2026, 9, 12, 14, 0)))).toBe('Good morning');
  });
});

describe('textoDoErro', () => {
  it('starts with a capital and ends with a period', () => {
    expect(textoDoErro('incorrect username or password')).toBe('Incorrect username or password.');
  });
  it('does not duplicate punctuation that already exists', () => {
    expect(textoDoErro('Corpo inválido.')).toBe('Corpo inválido.');
  });
  it('without a server message, explains what to do', () => {
    expect(textoDoErro(undefined)).toBe('Could not sign in. Please try again.');
    expect(textoDoErro('   ')).toBe('Could not sign in. Please try again.');
  });
});

describe('mascararEmail', () => {
  it('shows the start and the domain', () => {
    expect(mascararEmail('nome.sobrenome@gmail.com')).toBe('no••••••••••••@gmail.com');
    expect(mascararEmail('ab@x.com')).toBe('a•@x.com');
  });
});

describe('erroDaVolta', () => {
  it('explains each return from Google that did not open a session', () => {
    expect(erroDaVolta('google_cancelado')).toMatch(/cancelled/);
    expect(erroDaVolta('google_sem_acesso')).toMatch(/does not have access/);
    expect(erroDaVolta('google_falhou')).toMatch(/try again/);
    expect(erroDaVolta('google_indisponivel')).toMatch(/not configured/);
  });
  it('an unknown or absent code shows nothing', () => {
    expect(erroDaVolta(undefined)).toBeNull();
    expect(erroDaVolta('<script>')).toBeNull();
  });
});
