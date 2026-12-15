import { describe, expect, it } from 'vitest';
import { detectarBuraco, proximaExecucaoMs, type RegistroTail } from './reconciler-core.js';

const MIN = 60_000;
const HORA = 60 * MIN;

function reg(tsMs: number, id = `m${tsMs}`): RegistroTail {
  return { id, timestampMs: tsMs, fromMe: false, sender: '551199@s.whatsapp.net' };
}

describe('detectarBuraco', () => {
  const agora = 1_000 * HORA;

  it('chat up to date (lastActivity ≈ last local) → null', () => {
    const tail = [reg(agora - 2 * HORA), reg(agora - 1 * HORA)];
    expect(detectarBuraco(tail, (agora - 1 * HORA) / 1000, agora)).toBeNull();
  });

  it('lastActivity well ahead of the last local and no later msg → sem_ancora', () => {
    const tail = [reg(agora - 100 * HORA)];
    const b = detectarBuraco(tail, (agora - 1 * HORA) / 1000, agora);
    expect(b?.tipo).toBe('sem_ancora');
  });

  it('big jump in the middle of the tail → com_ancora on the first msg after the jump', () => {
    const tail = [reg(agora - 200 * HORA, 'antiga'), reg(agora - 1 * HORA, 'nova')];
    const b = detectarBuraco(tail, (agora - 1 * HORA) / 1000, agora);
    expect(b?.tipo).toBe('com_ancora');
    if (b?.tipo === 'com_ancora') expect(b.ancora.id).toBe('nova');
  });

  it('margin: a small difference (< 5 min) is not a gap', () => {
    const tail = [reg(agora - 2 * MIN)];
    expect(detectarBuraco(tail, (agora - 1 * MIN) / 1000, agora)).toBeNull();
  });

  it('no known lastActivity and no jump → null (does not invent a gap)', () => {
    const tail = [reg(agora - 50 * HORA)];
    expect(detectarBuraco(tail, null, agora)).toBeNull();
  });

  it('empty chat with known activity → sem_ancora', () => {
    const b = detectarBuraco([], (agora - 1 * HORA) / 1000, agora);
    expect(b?.tipo).toBe('sem_ancora');
  });
});

describe('proximaExecucaoMs', () => {
  it('schedules the interval minutes ahead, with a 1 min floor', () => {
    expect(proximaExecucaoMs(1000, 15)).toBe(1000 + 15 * MIN);
    expect(proximaExecucaoMs(1000, 0)).toBe(1000 + 1 * MIN);
    expect(proximaExecucaoMs(1000, -5)).toBe(1000 + 1 * MIN);
  });
});

// ── precisaAvatar: when it is worth fetching a contact profile photo ─────────
import { precisaAvatar } from './reconciler-core.js';

describe('precisaAvatar', () => {
  const DIA = 24 * HORA;
  const agora = 1_000 * DIA;

  it('active chat without an avatar → fetch', () => {
    expect(precisaAvatar(agora - 2 * DIA, null, agora)).toBe(true);
  });

  it('recent avatar (< 7 days) → does not fetch again', () => {
    expect(precisaAvatar(agora - 2 * DIA, agora - 3 * DIA, agora)).toBe(false);
  });

  it('old avatar (> 7 days) in an active chat → renew', () => {
    expect(precisaAvatar(agora - 2 * DIA, agora - 10 * DIA, agora)).toBe(true);
  });

  it('dead chat (> 30 days without a msg) → does not spend a fetch', () => {
    expect(precisaAvatar(agora - 60 * DIA, null, agora)).toBe(false);
  });
});
