import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type ExpedienteConfig,
  foraDoExpediente,
  horaLocal,
  lerExpediente,
  proximaAbertura,
} from './expediente';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wac-humano-exp-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const CFG_BASE = {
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

describe('foraDoExpediente', () => {
  it('missing file → false (never throws)', async () => {
    await expect(foraDoExpediente(dir)).resolves.toBe(false);
  });

  it('invalid JSON → false (never throws)', async () => {
    await writeFile(join(dir, 'expediente.json'), '{ inválido', 'utf8');
    await expect(foraDoExpediente(dir)).resolves.toBe(false);
  });

  it('ativo: false → false even outside the range', async () => {
    await writeFile(
      join(dir, 'expediente.json'),
      JSON.stringify({ ...CFG_BASE, ativo: false }),
      'utf8',
    );
    // Wednesday 03:00 BRT — outside any configured range
    const agora = new Date('2026-07-01T06:00:00Z');
    expect(await foraDoExpediente(dir, agora)).toBe(false);
  });

  it('ativo + within the day range → false', async () => {
    await writeFile(join(dir, 'expediente.json'), JSON.stringify(CFG_BASE), 'utf8');
    // Wednesday 10:00 BRT (2026-07-01 is a Wednesday) = 13:00 UTC
    const agora = new Date('2026-07-01T13:00:00Z');
    expect(await foraDoExpediente(dir, agora)).toBe(false);
  });

  it('ativo + outside the day range → true', async () => {
    await writeFile(join(dir, 'expediente.json'), JSON.stringify(CFG_BASE), 'utf8');
    // Wednesday 22:00 BRT = 2026-07-02 01:00 UTC
    const agora = new Date('2026-07-02T01:00:00Z');
    expect(await foraDoExpediente(dir, agora)).toBe(true);
  });

  it('ativo + a day with no configured range (Sunday) → true', async () => {
    await writeFile(join(dir, 'expediente.json'), JSON.stringify(CFG_BASE), 'utf8');
    // Sunday 2026-06-28 12:00 BRT = 15:00 UTC
    const agora = new Date('2026-06-28T15:00:00Z');
    expect(await foraDoExpediente(dir, agora)).toBe(true);
  });
});

const cfgV2: ExpedienteConfig = {
  ativo: true,
  timezone: 'America/Sao_Paulo',
  dias: { seg: ['09:00', '18:00'], ter: ['09:00', '18:00'] },
  recado_dentro: '',
  recado_fora: '',
  segurarEnvios: true,
};

describe('expediente v2', () => {
  it('horaLocal converts to the timezone', () => {
    expect(horaLocal(new Date('2026-09-14T22:30:00Z'), 'America/Sao_Paulo')).toEqual({
      hora: 19,
      diaSemana: 1,
    });
  });

  it('proximaAbertura: outside, Monday night → Tuesday 09:00 local', () => {
    const p = proximaAbertura(new Date('2026-09-14T22:30:00Z'), cfgV2);
    expect(p?.toISOString()).toBe('2026-09-15T12:00:00.000Z');
  });

  it('proximaAbertura: within business hours → null; no configured day → null', () => {
    expect(proximaAbertura(new Date('2026-09-14T15:00:00Z'), cfgV2)).toBeNull();
    expect(proximaAbertura(new Date('2026-09-14T15:00:00Z'), { ...cfgV2, dias: {} })).toBeNull();
  });

  it('lerExpediente reads segurarEnvios/presencaCoerente and returns null without a file', async () => {
    expect(await lerExpediente(dir)).toBeNull();
    await writeFile(
      join(dir, 'expediente.json'),
      JSON.stringify({ ...cfgV2, presencaCoerente: false }),
    );
    const lido = await lerExpediente(dir);
    expect(lido?.segurarEnvios).toBe(true);
    expect(lido?.presencaCoerente).toBe(false);
  });
});
