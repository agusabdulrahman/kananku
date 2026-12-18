import { describe, expect, it } from 'vitest';
import { DEFAULT_REPORT, normalizePhone, sanitizeReport } from './report-config';

describe('normalizePhone', () => {
  it('turns Indonesian local numbers into 62…', () => {
    expect(normalizePhone('0812-3456-7890')).toBe('6281234567890');
    expect(normalizePhone('08123456789')).toBe('628123456789');
  });

  it('accepts numbers that already carry the country code', () => {
    expect(normalizePhone('+62 812 3456 7890')).toBe('6281234567890');
    expect(normalizePhone('6281234567890')).toBe('6281234567890');
    expect(normalizePhone('+1 (415) 555-0123')).toBe('14155550123');
    expect(normalizePhone('0062 812 3456 7890')).toBe('6281234567890');
  });

  it('drops a stray 0 after the country code', () => {
    expect(normalizePhone('62 0812 3456 7890')).toBe('6281234567890');
  });

  it('is idempotent and rejects bad lengths', () => {
    const once = normalizePhone('081234567890') as string;
    expect(normalizePhone(once)).toBe(once);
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
