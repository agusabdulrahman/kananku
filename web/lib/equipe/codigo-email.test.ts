import { describe, expect, it } from 'vitest';
import {
  type EstadoCodigos,
  MAX_ENVIOS,
  MAX_ENVIOS_DIA,
  MAX_FALHAS_DIA,
  MAX_TENTATIVAS,
  VALIDADE_MS,
  conferirCodigo,
  emailDoCodigo,
  estadoDoArquivo,
  registrarCodigo,
} from './codigo-email';

const CHAVE = 'chave-de-teste';
const T0 = 1_800_000_000_000;
const MIN = 60_000;

describe('registrarCodigo', () => {
  it('keeps only the code\'s hash, with an expiry', () => {
    const r = registrarCodigo({}, 'dono@x.com', '123456', T0, CHAVE);
    expect(r.ok).toBe(true);
    const e = r.estado['dono@x.com']!;
    expect(JSON.stringify(e)).not.toContain('123456');
    expect(e.expira).toBe(T0 + VALIDADE_MS);
    expect(e.tentativas).toBe(0);
  });
  it(`limits to ${MAX_ENVIOS} sends every 10 minutes per email`, () => {
    let estado: EstadoCodigos = {};
    for (let i = 0; i < MAX_ENVIOS; i++) {
      const r = registrarCodigo(estado, 'dono@x.com', '11111' + i, T0 + i * MIN, CHAVE);
      expect(r.ok).toBe(true);
      estado = r.estado;
    }
    expect(registrarCodigo(estado, 'dono@x.com', '999999', T0 + 3 * MIN, CHAVE).ok).toBe(false);
    // Passados os 10 minutos do primeiro envio, libera de novo.
    expect(registrarCodigo(estado, 'dono@x.com', '999999', T0 + 10 * MIN + 1, CHAVE).ok).toBe(true);
  });
  it('a new code replaces the previous one', () => {
    const a = registrarCodigo({}, 'dono@x.com', '111111', T0, CHAVE).estado;
    const b = registrarCodigo(a, 'dono@x.com', '222222', T0 + MIN, CHAVE).estado;
    expect(conferirCodigo(b, 'dono@x.com', '111111', T0 + MIN, CHAVE).ok).toBe(false);
  });
  it('cleans old entries of other emails', () => {
    const velho = registrarCodigo({}, 'velho@x.com', '111111', T0, CHAVE).estado;
    const r = registrarCodigo(velho, 'dono@x.com', '222222', T0 + 25 * 60 * MIN, CHAVE);
    expect(Object.keys(r.estado)).toEqual(['dono@x.com']);
  });
});

describe('conferirCodigo', () => {
  const base = registrarCodigo({}, 'dono@x.com', '123456', T0, CHAVE).estado;
  it('the right code works only once', () => {
    const r = conferirCodigo(base, 'dono@x.com', '123456', T0 + MIN, CHAVE);
    expect(r.ok).toBe(true);
    expect(conferirCodigo(r.estado, 'dono@x.com', '123456', T0 + MIN, CHAVE).ok).toBe(false);
  });
  it('accepts the code with surrounding spaces', () => {
    expect(conferirCodigo(base, 'dono@x.com', ' 123 456 ', T0 + MIN, CHAVE).ok).toBe(true);
  });
  it('an expired code does not work', () => {
    const r = conferirCodigo(base, 'dono@x.com', '123456', T0 + VALIDADE_MS + 1, CHAVE);
    expect(r).toMatchObject({ ok: false, motivo: 'vencido' });
  });
  it(`after ${MAX_TENTATIVAS} errors the code dies, even the right one`, () => {
    let estado = base;
    for (let i = 0; i < MAX_TENTATIVAS; i++) {
      const r = conferirCodigo(estado, 'dono@x.com', '000000', T0 + MIN, CHAVE);
      expect(r.ok).toBe(false);
      estado = r.estado;
    }
    expect(conferirCodigo(estado, 'dono@x.com', '123456', T0 + MIN, CHAVE)).toMatchObject({ ok: false, motivo: 'tentativas' });
  });
  it('an email with no requested code does not get in', () => {
    expect(conferirCodigo({}, 'dono@x.com', '123456', T0, CHAVE)).toMatchObject({ ok: false, motivo: 'sem_codigo' });
  });
});

describe('emailDoCodigo', () => {
  it('subject with the code and a body that says the validity and what to do if you did not ask', () => {
    const e = emailDoCodigo('482913', 'Balcão <acesso@exemplo.com>', 'dono@x.com');
    expect(e.from).toBe('Balcão <acesso@exemplo.com>');
    expect(e.to).toEqual(['dono@x.com']);
    expect(e.subject).toContain('482913');
    expect(e.text).toContain('482913');
    expect(e.text).toMatch(/10 minutos/);
    expect(e.text).toMatch(/não pediu/i);
    expect(e.html).toContain('482913');
  });
});

describe('attacks on the code', () => {
  const H = 60 * MIN;
  it('an Object property name does not become an entry nor break the state', () => {
    for (const nome of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      const r = conferirCodigo({}, nome, '123456', T0, CHAVE);
      expect(r).toMatchObject({ ok: false, motivo: 'sem_codigo' });
      expect(Object.keys(r.estado)).toEqual([]);
      expect(registrarCodigo(r.estado, 'dono@x.com', '111111', T0, CHAVE).ok).toBe(true);
    }
  });
  it(`errors add up for 24 h even with a new code: on the ${MAX_FALHAS_DIA}th it locks`, () => {
    let estado: EstadoCodigos = {};
    let erros = 0;
    for (let rodada = 0; erros < MAX_FALHAS_DIA; rodada++) {
      estado = registrarCodigo(estado, 'dono@x.com', '123456', T0 + rodada * 11 * MIN, CHAVE).estado;
      for (let i = 0; i < MAX_TENTATIVAS && erros < MAX_FALHAS_DIA; i++, erros++) {
        estado = conferirCodigo(estado, 'dono@x.com', '000000', T0 + rodada * 11 * MIN + 1, CHAVE).estado;
      }
    }
    const depois = T0 + 3 * H;
    // Locked: no new code goes out, and the right one does not get in.
    expect(registrarCodigo(estado, 'dono@x.com', '654321', depois, CHAVE)).toMatchObject({ ok: false, motivo: 'bloqueado' });
    expect(conferirCodigo(estado, 'dono@x.com', '123456', depois, CHAVE)).toMatchObject({ ok: false, motivo: 'bloqueado' });
    // 24 h depois do primeiro erro, a janela solta.
    expect(registrarCodigo(estado, 'dono@x.com', '654321', T0 + 25 * H, CHAVE).ok).toBe(true);
  });
  it(`at most ${MAX_ENVIOS_DIA} codes per email in 24 h`, () => {
    let estado: EstadoCodigos = {};
    for (let i = 0; i < MAX_ENVIOS_DIA; i++) {
      const r = registrarCodigo(estado, 'dono@x.com', '111111', T0 + i * 11 * MIN, CHAVE);
      expect(r.ok).toBe(true);
      estado = r.estado;
    }
    expect(registrarCodigo(estado, 'dono@x.com', '111111', T0 + MAX_ENVIOS_DIA * 11 * MIN, CHAVE)).toMatchObject({
      ok: false,
      motivo: 'muitos_envios',
    });
  });
  it('tampered file: invalid entries and prototype keys are discarded', () => {
    const lido = estadoDoArquivo(
      JSON.parse('{"constructor":{"tentativas":null},"__proto__":{"x":1},"lixo":"x","dono@x.com":{"hash":"h","expira":1,"tentativas":0,"envios":[1],"falhas":[]}}'),
    );
    expect(Object.keys(lido)).toEqual(['dono@x.com']);
    expect(estadoDoArquivo(null)).toEqual({});
    expect(estadoDoArquivo([1, 2])).toEqual({});
  });
});
