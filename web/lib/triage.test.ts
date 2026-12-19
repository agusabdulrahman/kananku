import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// .triage.json deriva de DATA_DIR (resolvido no import de ./paths a partir de
// WAC_DATA_DIR). Sets the env and imports dynamically so as not to touch the real data/.
let tmp: string;
let mod: typeof import('./triage');

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wa-triage-'));
  await mkdir(join(tmp, 'data'), { recursive: true });
  process.env.WAC_DATA_DIR = join(tmp, 'data');
  mod = await import('./triage');
});

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

const TRIAGE = () => join(tmp, 'data', '.triage.json');

describe('setAlert / readTriage.alertar', () => {
  it('empty default', async () => {
    expect((await mod.readTriage()).alertar).toEqual({});
  });

  it('turns on, is idempotent, and turning off removes the key', async () => {
    await mod.setAlert('dm-1', true);
    await mod.setAlert('dm-1', true); // idempotente
    expect((await mod.readTriage()).alertar).toEqual({ 'dm-1': true });

    await mod.setAlert('dm-1', false);
    expect((await mod.readTriage()).alertar['dm-1']).toBeUndefined();
  });

  it('normalizes the key with slugify (a raw group name becomes the folder slug)', async () => {
    // Regression: the notifier does fs.watch on data/<slug>/; a raw name caused ENOENT.
    await mod.setAlert('Acme Corp', true);
    const state = await mod.readTriage();
    expect(state.alertar['acme-corp']).toBe(true);
    expect(state.alertar['Acme Corp']).toBeUndefined();
    await mod.setAlert('Acme Corp', false); // desliga pela mesma chave crua
    expect((await mod.readTriage()).alertar['acme-corp']).toBeUndefined();
  });

  it('setTypos: default off, liga, desliga, normaliza chave', async () => {
    // default ausente = OFF
    expect((await mod.readTriage()).typos['grupo-novo']).toBeUndefined();
    // liga
    await mod.setTypos('grupo-novo', true);
    expect((await mod.readTriage()).typos['grupo-novo']).toBe(true);
    // a raw key (name with a space/capital) normalizes to the same slug
    await mod.setTypos('Acme Corp', true);
    expect((await mod.readTriage()).typos['acme-corp']).toBe(true);
    // desliga remove a chave
    await mod.setTypos('grupo-novo', false);
    expect((await mod.readTriage()).typos['grupo-novo']).toBeUndefined();
  });

  it('readTriage normalizes corrupted typos (discards non-true)', async () => {
    await mod.setTypos('ok2', true);
    // injeta lixo direto no arquivo
    const raw = JSON.parse(await readFile(TRIAGE(), 'utf8'));
    raw.typos.lixo = 'sim';
    raw.typos.falso = false;
    const { writeFile } = await import('node:fs/promises');
    await writeFile(TRIAGE(), JSON.stringify(raw), 'utf8');
    const state = await mod.readTriage();
    expect(state.typos.ok2).toBe(true);
    expect(state.typos.lixo).toBeUndefined();
    expect(state.typos.falso).toBeUndefined();
  });

  it('does not affect other triage fields', async () => {
    await mod.setNote('grupo-x', 'cliente VIP');
    await mod.setAlert('grupo-x', true);
    const state = await mod.readTriage();
    expect(state.alertar['grupo-x']).toBe(true);
    expect(state.notes['grupo-x']).toBe('cliente VIP');
  });

  it('readTriage normalizes corrupted alertar (discards non-boolean)', async () => {
    await mod.setAlert('ok', true);
    // injeta lixo direto no arquivo
    const raw = JSON.parse(await readFile(TRIAGE(), 'utf8'));
    raw.alertar.lixo = 'sim';
    raw.alertar.numero = 1;
    const { writeFile } = await import('node:fs/promises');
    await writeFile(TRIAGE(), JSON.stringify(raw), 'utf8');
    const state = await mod.readTriage();
    expect(state.alertar.ok).toBe(true);
    expect(state.alertar.lixo).toBeUndefined();
    expect(state.alertar.numero).toBeUndefined();
  });
});

describe('setAgente / setExecutor', () => {
  it('missing default: agent and executor empty', async () => {
    const t = await mod.readTriage();
    expect(t.agente).toEqual({});
    expect(t.executor).toEqual({});
  });

  it('issue and pr persist; off removes the key', async () => {
    await mod.setAgente('grupo-x', 'issue');
    expect((await mod.readTriage()).agente).toEqual({ 'grupo-x': 'issue' });
    await mod.setAgente('grupo-x', 'pr');
    expect((await mod.readTriage()).agente).toEqual({ 'grupo-x': 'pr' });
    await mod.setAgente('grupo-x', 'off');
    expect((await mod.readTriage()).agente).toEqual({});
  });

  it('executor copilot persiste; claude (default) remove a chave', async () => {
    await mod.setExecutor('grupo-x', 'copilot');
    expect((await mod.readTriage()).executor).toEqual({ 'grupo-x': 'copilot' });
    await mod.setExecutor('grupo-x', 'claude');
    expect((await mod.readTriage()).executor).toEqual({});
  });

  it('an unknown value written by hand is ignored on read', async () => {
    const raw = JSON.parse(await readFile(TRIAGE(), 'utf8')) as Record<string, unknown>;
    raw.agente = { 'grupo-y': 'banana' };
    raw.executor = { 'grupo-y': 'gemini' };
    await writeFile(TRIAGE(), JSON.stringify(raw));
    const t = await mod.readTriage();
    expect(t.agente).toEqual({});
    expect(t.executor).toEqual({});
  });
});

describe('setLatenciaMaxima', () => {
  it('writes whole seconds; null or 0 removes; read ignores garbage', async () => {
    await mod.setLatenciaMaxima('dm-9', 900.4);
    expect((await mod.readTriage()).latenciaMaxima).toEqual({ 'dm-9': 900 });
    await mod.setLatenciaMaxima('dm-9', null);
    expect((await mod.readTriage()).latenciaMaxima['dm-9']).toBeUndefined();
    await writeFile(TRIAGE(), JSON.stringify({ latenciaMaxima: { a: -1, b: 'x', c: 30 } }));
    expect((await mod.readTriage()).latenciaMaxima).toEqual({ c: 30 });
  });
});

describe('setSinalIgnorado', () => {
  it('writes an ISO timestamp when ignoring and removes the key when undoing', async () => {
    await mod.setSinalIgnorado('acme|espera', true);
    const t1 = await mod.readTriage();
    expect(typeof t1.sinaisIgnorados['acme|espera']).toBe('string');
    await mod.setSinalIgnorado('acme|espera', false);
    const t2 = await mod.readTriage();
    expect(t2.sinaisIgnorados['acme|espera']).toBeUndefined();
  });
});
