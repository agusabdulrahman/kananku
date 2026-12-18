import { describe, expect, it } from 'vitest';
import { DEFAULT_REPORT, normalizePhone, sanitizeReport } from './report-config';

describe('normalizePhone', () => {
  it('keeps digits only and enforces length', () => {
    expect(normalizePhone('+55 (11) 99999-0000')).toBe('5511999990000');
    expect(normalizePhone('123')).toBeNull();
    expect(normalizePhone('1'.repeat(16))).toBeNull();
  });
});

describe('sanitizeReport', () => {
  it('returns safe defaults for garbage', () => {
    expect(sanitizeReport(null)).toEqual({ ...DEFAULT_REPORT, enabled: false });
    expect(sanitizeReport('x').recipients).toEqual([]);
  });

  it('validates time, days and recipients', () => {
    const r = sanitizeReport({
      enabled: true,
      time: '25:99',
      days: [1, 1, 9, 3],
      recipients: ['5511999990000', '5511999990000', 'abc'],
    });
    expect(r.time).toBe('17:00');
    expect(r.days).toEqual([1, 3]);
    expect(r.recipients).toEqual(['5511999990000']);
    expect(r.enabled).toBe(true);
  });

  it('defaults to WIB and only accepts Indonesian zones', () => {
    expect(sanitizeReport({}).timezone).toBe('Asia/Jakarta');
    expect(sanitizeReport({ timezone: 'Asia/Jayapura' }).timezone).toBe('Asia/Jayapura');
    expect(sanitizeReport({ timezone: 'America/Sao_Paulo' }).timezone).toBe('Asia/Jakarta');
  });

  it('keeps a valid lastSentDay and drops a malformed one', () => {
    expect(sanitizeReport({ lastSentDay: '2026-12-18' }).lastSentDay).toBe('2026-12-18');
    expect(sanitizeReport({ lastSentDay: 'yesterday' }).lastSentDay).toBeUndefined();
  });
});
