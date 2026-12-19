import { describe, expect, it } from 'vitest';
import { horaBRT } from './context';

describe('horaBRT', () => {
  it('converts UTC to Brasília (-3h): an evening message gets the right time', () => {
    // 01:11 UTC = 22:11 the previous day in BRT (easy to misread as 01h).
    expect(horaBRT('2026-06-26T01:11:00.000Z')).toBe('25/06, 22:11');
    expect(horaBRT('2026-06-26T00:25:00.000Z')).toBe('25/06, 21:25');
  });

  it('same date when it does not cross midnight', () => {
    expect(horaBRT('2026-06-26T16:19:38.000Z')).toBe('26/06, 13:19');
  });

  it('an invalid date falls back to the raw value', () => {
    expect(horaBRT('não-é-data')).toBe('não-é-data');
  });
});
