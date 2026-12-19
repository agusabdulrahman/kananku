import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let tmp: string;
let mod: typeof import('./contratos');
beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wa-contratos-'));
  await mkdir(join(tmp, 'data'), { recursive: true });
  process.env.WAC_DATA_DIR = join(tmp, 'data');
  mod = await import('./contratos');
});
afterAll(async () => rm(tmp, { recursive: true, force: true }));

describe('validarPatch', () => {
  it('accepts valid fields and normalizes', () => {
    expect(mod.validarPatch({ estado: 'ativo', inicio: '2026-01-10', fim: null, valorMensal: 2500, nota: ' x ' }))
      .toEqual({ estado: 'ativo', inicio: '2026-01-10', fim: null, valorMensal: 2500, nota: 'x' });
  });
  it('message limit: positive integer, or empty for no limit', () => {
    expect(mod.validarPatch({ limiteMensagens: 300 })).toEqual({ limiteMensagens: 300 });
    expect(mod.validarPatch({ limiteMensagens: '450' })).toEqual({ limiteMensagens: 450 });
    expect(mod.validarPatch({ limiteMensagens: '' })).toEqual({ limiteMensagens: null });
    expect(mod.validarPatch({ limiteMensagens: null })).toEqual({ limiteMensagens: null });
    for (const ruim of [0, -5, 2.5, 'muito']) expect(() => mod.validarPatch({ limiteMensagens: ruim })).toThrow(/limiteMensagens/);
  });
  it('refuses unknown state, malformed date, negative value and end before start', () => {
    expect(() => mod.validarPatch({ estado: 'vip' })).toThrow(/estado/);
    expect(() => mod.validarPatch({ fim: '10/01/2026' })).toThrow(/YYYY-MM-DD/);
    expect(() => mod.validarPatch({ valorMensal: -1 })).toThrow(/valorMensal/);
    expect(() => mod.validarPatch({ inicio: '2026-05-01', fim: '2026-04-01' })).toThrow(/end/);
  });
});

describe('setContrato / readContratos', () => {
  it('a missing default is CONTRATO_PADRAO; patch merges and persists; normalized key', async () => {
    expect(await mod.readContratos()).toEqual({});
    const c = await mod.setContrato('Cliente A', { estado: 'ativo', valorMensal: 1000 });
    expect(c).toEqual({ ...mod.CONTRATO_PADRAO, estado: 'ativo', valorMensal: 1000 });
    const c2 = await mod.setContrato('cliente-a', { fim: '2026-12-31' });
    expect(c2.estado).toBe('ativo');
    expect((await mod.readContratos())['cliente-a']?.fim).toBe('2026-12-31');
  });
  it('end before start considering what is already saved is refused', async () => {
    await mod.setContrato('cliente-b', { inicio: '2026-06-01' });
    await expect(mod.setContrato('cliente-b', { fim: '2026-05-01' })).rejects.toThrow(/end/);
  });
  it('a contract saved before the limit existed counts as no limit', async () => {
    await writeFile(
      join(tmp, 'data', '.contratos.json'),
      JSON.stringify({ velho: { estado: 'ativo', inicio: null, fim: null, valorMensal: 900, nota: '' } }),
    );
    expect((await mod.readContratos()).velho).toEqual({ ...mod.CONTRATO_PADRAO, estado: 'ativo', valorMensal: 900 });
    expect((await mod.setContrato('velho', { limiteMensagens: 200 })).limiteMensagens).toBe(200);
  });
  it('garbage in the file is ignored', async () => {
    await writeFile(join(tmp, 'data', '.contratos.json'), JSON.stringify({ x: { estado: 'zzz' }, y: 'nao' }));
    expect(await mod.readContratos()).toEqual({});
  });
});
