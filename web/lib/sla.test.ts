import { describe, expect, it } from 'vitest';
import {
  SLA_MAX_IDADE_MS,
  aguardandoValido,
  buildSlaInfo,
  countByBand,
  getBand,
  relativeLabel,
} from './sla';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('getBand', () => {
  it('classifies the 59 min, 1 h, 4 h and 24 h boundaries', () => {
    expect(getBand(0)).toBe('fresh');
    expect(getBand(59 * MIN)).toBe('fresh');
    expect(getBand(HOUR - 1)).toBe('fresh');

    expect(getBand(HOUR)).toBe('mild');
    expect(getBand(4 * HOUR - 1)).toBe('mild');

    expect(getBand(4 * HOUR)).toBe('warm');
    expect(getBand(DAY - 1)).toBe('warm');

    expect(getBand(DAY)).toBe('hot');
    expect(getBand(48 * HOUR)).toBe('hot');
  });
});

describe('relativeLabel', () => {
  it('formats now, minutes, hours, 1 day and N days', () => {
    expect(relativeLabel(0)).toBe('now');
    expect(relativeLabel(59_999)).toBe('now');

    expect(relativeLabel(MIN)).toBe('1m ago');
    expect(relativeLabel(59 * MIN)).toBe('59m ago');

    expect(relativeLabel(HOUR)).toBe('1h ago');
    expect(relativeLabel(4 * HOUR)).toBe('4h ago');
    expect(relativeLabel(23 * HOUR)).toBe('23h ago');

    expect(relativeLabel(DAY)).toBe('1 day ago');
    expect(relativeLabel(47 * HOUR)).toBe('1 day ago');

    expect(relativeLabel(2 * DAY)).toBe('2 days ago');
    expect(relativeLabel(5 * DAY)).toBe('5 days ago');
  });
});

describe('buildSlaInfo, countByBand and aguardandoValido', () => {
  it('computes a non-negative waitingMs and aggregates bands', () => {
    const now = Date.parse('2026-12-07T12:00:00.000Z');
    const info = buildSlaInfo('2026-12-07T07:00:00.000Z', now);
    expect(info).toEqual({
      waitingSince: '2026-12-07T07:00:00.000Z',
      waitingMs: 5 * HOUR,
      band: 'warm',
      label: '5h ago',
    });

    const future = buildSlaInfo('2026-12-07T13:00:00.000Z', now);
    expect(future.waitingMs).toBe(0);
    expect(future.band).toBe('fresh');
    expect(future.label).toBe('now');

    expect(countByBand([{ band: 'fresh' }, { band: 'warm' }, { band: 'warm' }])).toEqual({
      fresh: 1,
      mild: 0,
      warm: 2,
      hot: 0,
    });

    expect(aguardandoValido(SLA_MAX_IDADE_MS)).toBe(true);
    expect(aguardandoValido(SLA_MAX_IDADE_MS + 1)).toBe(false);
  });
});