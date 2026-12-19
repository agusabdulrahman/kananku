import { describe, expect, it } from 'vitest';
import { config } from '../proxy';
import { CLASSIFICACAO } from './classificacao-rotas';

/** The proxy only runs on paths that match the matcher; outside it the route is public. */
const passaPeloProxy = (caminho: string) => new RegExp(`^${config.matcher[0]}$`).test(caminho);

describe('proxy public routes', () => {
  it('the privacy policy opens without login', () => {
    expect(passaPeloProxy('/privacidade')).toBe(false);
  });
  it('prefixo parecido continua protegido', () => {
    expect(passaPeloProxy('/privacidadex')).toBe(true);
    expect(passaPeloProxy('/privacidade/x')).toBe(true);
    expect(passaPeloProxy('/landing')).toBe(true);
    expect(passaPeloProxy('/agenda')).toBe(true);
    expect(passaPeloProxy('/login')).toBe(false);
  });
  it('signing in with Google and with a code open without a session (the session is born through them)', () => {
    expect(passaPeloProxy('/api/login')).toBe(false);
    expect(passaPeloProxy('/api/login/google')).toBe(false);
    expect(passaPeloProxy('/api/login/google/callback')).toBe(false);
    expect(passaPeloProxy('/api/login/codigo')).toBe(false);
    expect(passaPeloProxy('/api/login/codigo/verificar')).toBe(false);
    expect(passaPeloProxy('/api/loginx')).toBe(true);
    expect(passaPeloProxy('/api/logins/google')).toBe(true);
  });
  it('everything under /api/login is public on purpose: a new route there is not born open by accident', () => {
    const sob = Object.keys(CLASSIFICACAO).filter((f) => f.startsWith('api/login/') || f === 'api/login/route.ts');
    expect(sob.length).toBeGreaterThan(0);
    for (const f of sob) expect([f, CLASSIFICACAO[f]]).toEqual([f, 'publico']);
  });
});
