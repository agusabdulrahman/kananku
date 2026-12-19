import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let tmp: string;
let mod: typeof import('./despacho-store');

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wa-despacho-'));
  await mkdir(join(tmp, 'data'), { recursive: true });
  process.env.WAC_DATA_DIR = join(tmp, 'data');
  mod = await import('./despacho-store');
});
afterAll(async () => rm(tmp, { recursive: true, force: true }));

const agora = new Date('2026-09-04T09:10:12.000Z');

describe('passadaValida / validarItem', () => {
  it('accepts YYYY-MM-DDTHHmm and refuses the rest', () => {
    expect(mod.passadaValida('2026-09-04T0610')).toBe(true);
    expect(mod.passadaValida('2026-09-04T06:10')).toBe(false);
    expect(mod.passadaValida('../x')).toBe(false);
  });
  it('requires slug, cliente, tipo and titulo; normalizes optionals', () => {
    const item = mod.validarItem({ slug: 'g', cliente: 'G', tipo: 'pergunta', titulo: 'T', texto: 'oi' });
    expect(item).toEqual({ slug: 'g', cliente: 'G', tipo: 'pergunta', titulo: 'T', url: null, texto: 'oi', issue: null, acao: 'enviar', label: null });
    expect(() => mod.validarItem({ slug: 'g', cliente: 'G', tipo: 'x', titulo: 'T' })).toThrow(/invalid type/);
    expect(() => mod.validarItem({ slug: 'g', cliente: 'G', tipo: 'issue' })).toThrow(/titulo/);
  });
  it('acao default: pergunta → enviar, issue/bug → label, info → nenhuma', () => {
    expect(mod.validarItem({ slug: 'g', cliente: 'G', tipo: 'issue', titulo: 'T' }).acao).toBe('label');
    expect(mod.validarItem({ slug: 'g', cliente: 'G', tipo: 'bug', titulo: 'T' }).acao).toBe('label');
    expect(mod.validarItem({ slug: 'g', cliente: 'G', tipo: 'info', titulo: 'T' }).acao).toBe('nenhuma');
  });
});

describe('gravarDespacho / listarDespachos', () => {
  it('writes with increasing global numbering and ids per pass', async () => {
    const a = await mod.gravarDespacho('2026-09-04T0610', [
      { slug: 'g', cliente: 'G', tipo: 'issue', titulo: 'A', url: 'https://github.com/o/r/issues/1', issue: { repo: 'o/r', numero: 1 } },
      { slug: 'g', cliente: 'G', tipo: 'pergunta', titulo: 'B', texto: 'vc quer X?' },
    ], agora);
    expect(a.itens.map((i) => i.n)).toEqual([1, 2]);
    expect(a.itens[0]?.id).toBe('2026-09-04T0610-1');
    expect(a.enviadoEm).toBeNull();
    expect(a.itens[1]?.acao).toBe('enviar');

    const b = await mod.gravarDespacho('2026-09-04T1300', [
      { slug: 'h', cliente: 'H', tipo: 'info', titulo: 'C' },
    ], agora);
    expect(b.itens[0]?.n).toBe(3);

    const lista = await mod.listarDespachos();
    expect(lista.map((d) => d.passada)).toEqual(['2026-09-04T0610', '2026-09-04T1300']);
    const emDisco = JSON.parse(await readFile(join(tmp, 'data', 'despacho', '2026-09-04T0610.json'), 'utf8'));
    expect(emDisco.itens[0].executadoEm).toBeNull();
  });
  it('refuses an invalid pass', async () => {
    await expect(mod.gravarDespacho('x', [], agora)).rejects.toThrow(/passada/);
  });
});

// ── idempotency: re-POSTing the same pass must not reset progress ──────
// O workflow do GitHub pode re-rodar (retry, painel reiniciado no meio) e
// mandar a mesma passada de novo. Sobrescrever o arquivo resetaria enviadoEm
// and every executadoEm already marked, reopening for the operator items they had already
// decided, and possibly resending a question to the client a second time.
describe('gravarDespacho is idempotent per pass', () => {
  it('a second write with different items does not overwrite the existing file', async () => {
    const passada = '2026-09-04T0700';
    const arquivo = join(tmp, 'data', 'despacho', `${passada}.json`);

    const primeira = await mod.gravarDespacho(passada, [
      { slug: 'g', cliente: 'G', tipo: 'issue', titulo: 'Original' },
    ], agora);
    expect(primeira.jaExistia).toBeFalsy();
    const nOriginal = primeira.itens[0]?.n;

    // Simulates operator progress: marks the item as executed and the send as done.
    const emDisco = JSON.parse(await readFile(arquivo, 'utf8'));
    emDisco.enviadoEm = '2026-09-04T09:15:00.000Z';
    emDisco.itens[0].executadoEm = '2026-09-04T09:20:00.000Z';
    emDisco.itens[0].resultado = 'ok';
    await writeFile(arquivo, JSON.stringify(emDisco));

    const segunda = await mod.gravarDespacho(passada, [
      { slug: 'h', cliente: 'H', tipo: 'bug', titulo: 'Diferente' },
    ], agora);

    expect(segunda.jaExistia).toBe(true);
    expect(segunda.itens.map((i) => i.n)).toEqual([nOriginal]);
    expect(segunda.itens[0]?.titulo).toBe('Original');
    expect(segunda.enviadoEm).toBe('2026-09-04T09:15:00.000Z');
    expect(segunda.itens[0]?.executadoEm).toBe('2026-09-04T09:20:00.000Z');

    const emDiscoDepois = JSON.parse(await readFile(arquivo, 'utf8'));
    expect(emDiscoDepois).toEqual(emDisco);
  });
});

describe('listarDespachos from a pass', () => {
  it('reads only the files named from the requested pass (the name is the date)', async () => {
    await mod.gravarDespacho('2026-08-01T0610', [{ slug: 'velho', cliente: 'V', tipo: 'pergunta', titulo: 'T', texto: 'x' }], agora);
    await mod.gravarDespacho('2026-09-10T0610', [{ slug: 'novo', cliente: 'N', tipo: 'pergunta', titulo: 'T', texto: 'y' }], agora);
    const recentes = await mod.listarDespachos({ desde: '2026-09-05T0000' });
    expect(recentes.map((d) => d.passada)).toEqual(['2026-09-10T0610']);
    const todos = await mod.listarDespachos();
    expect(todos.map((d) => d.passada)).toContain('2026-08-01T0610');
  });
});
