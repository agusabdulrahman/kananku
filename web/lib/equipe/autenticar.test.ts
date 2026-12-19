import { describe, expect, it } from 'vitest';
import { credenciaisDoDono, donoPorBasic, igualSeguro, metaDoPainel, quemPelaSessao } from './autenticar';
import { assinarSessao, novaSessao } from './sessao';
import type { Usuario } from './usuarios';

const cred = { user: 'operador', pass: 'senha-do-dono' };
const CHAVE = 'k';
const AGORA = 1_800_000_000;
const basic = (u: string, p: string) => `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`;
const ana: Usuario = {
  login: 'ana', nome: 'Ana', senha: 'scrypt$a$b', ativo: true, versao: 2,
  chats: [], criadoEm: '2026-10-06T00:00:00.000Z', ultimoAcesso: null,
};
const achar = async (login: string) => (login === 'ana' ? ana : null);

describe('dono por Basic', () => {
  it('checks user and password', () => {
    expect(donoPorBasic(basic('operador', 'senha-do-dono'), cred)).toBe(true);
    expect(donoPorBasic(basic('operador', 'errada'), cred)).toBe(false);
    expect(donoPorBasic(basic('ana', 'senha-do-dono'), cred)).toBe(false);
    expect(donoPorBasic('Bearer x', cred)).toBe(false);
    expect(donoPorBasic(null, cred)).toBe(false);
  });
  it('igualSeguro compares content, including different lengths', () => {
    expect(igualSeguro('abc', 'abc')).toBe(true);
    expect(igualSeguro('abc', 'abcd')).toBe(false);
  });
});

describe('quemPelaSessao', () => {
  const tok = (login: string, papel: 'dono' | 'atendente', v: number) =>
    assinarSessao(novaSessao(login, papel, v, AGORA), CHAVE);

  it('owner: the login has to be PANEL_USER', async () => {
    expect(await quemPelaSessao(tok('operador', 'dono', 0), cred, achar, CHAVE, AGORA)).toEqual({ papel: 'dono', login: 'operador' });
    expect(await quemPelaSessao(tok('ana', 'dono', 0), cred, achar, CHAVE, AGORA)).toBeNull();
  });
  it('an active attendant with the current version gets in', async () => {
    expect(await quemPelaSessao(tok('ana', 'atendente', 2), cred, achar, CHAVE, AGORA)).toEqual({ papel: 'atendente', login: 'ana' });
  });
  it('old version, deactivated or deleted account → null', async () => {
    expect(await quemPelaSessao(tok('ana', 'atendente', 1), cred, achar, CHAVE, AGORA)).toBeNull();
    const desativada = async () => ({ ...ana, ativo: false });
    expect(await quemPelaSessao(tok('ana', 'atendente', 2), cred, desativada, CHAVE, AGORA)).toBeNull();
    expect(await quemPelaSessao(tok('bia', 'atendente', 2), cred, achar, CHAVE, AGORA)).toBeNull();
  });
  it('no cookie → null', async () => {
    expect(await quemPelaSessao(undefined, cred, achar, CHAVE, AGORA)).toBeNull();
  });
});

describe('utilities', () => {
  it('credenciaisDoDono requires both variables', () => {
    expect(credenciaisDoDono({ PANEL_USER: 'u', PANEL_PASS: 'p' })).toEqual({ user: 'u', pass: 'p' });
    expect(credenciaisDoDono({ PANEL_USER: 'u' })).toBeNull();
  });
});

describe('metaDoPainel (stamp of the owner\'s send through the panel)', () => {
  const tok = (login: string, papel: 'dono' | 'atendente', v = 0) => assinarSessao(novaSessao(login, papel, v, AGORA), CHAVE);

  it('owner cookie, no Basic → stamp with the owner\'s login', () => {
    expect(metaDoPainel(tok('operador', 'dono'), null, cred, CHAVE, AGORA)).toEqual({ ator: 'painel', usuario: 'operador' });
  });
  it('with Basic (MCP, standby, sync) → no stamp, even with a cookie', () => {
    expect(metaDoPainel(tok('operador', 'dono'), basic('operador', 'senha-do-dono'), cred, CHAVE, AGORA)).toBeUndefined();
    expect(metaDoPainel(undefined, basic('operador', 'senha-do-dono'), cred, CHAVE, AGORA)).toBeUndefined();
  });
  it('no cookie, attendant cookie, tampered, expired or from another owner → no stamp', () => {
    expect(metaDoPainel(undefined, null, cred, CHAVE, AGORA)).toBeUndefined();
    expect(metaDoPainel(tok('ana', 'atendente', 2), null, cred, CHAVE, AGORA)).toBeUndefined();
    expect(metaDoPainel(`${tok('operador', 'dono')}x`, null, cred, CHAVE, AGORA)).toBeUndefined();
    expect(metaDoPainel(tok('operador', 'dono'), null, cred, CHAVE, AGORA + 31 * 24 * 3600)).toBeUndefined();
    expect(metaDoPainel(tok('outro', 'dono'), null, cred, CHAVE, AGORA)).toBeUndefined();
  });
  it('panel with no configured login (local dev) → no stamp', () => {
    expect(metaDoPainel(tok('operador', 'dono'), null, null, CHAVE, AGORA)).toBeUndefined();
    expect(metaDoPainel(tok('operador', 'dono'), null, cred, null, AGORA)).toBeUndefined();
  });
});
