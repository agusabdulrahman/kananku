import { describe, expect, it } from 'vitest';
import { dataCurta, dataLonga, instanteCurto, instanteLongo } from './formatar-data';

// The test process runs in UTC (vitest pins TZ), but the operator's browser
// is in America/Sao_Paulo. A pure date must not depend on that: the cases below
// hit exactly the turnovers where converting through `Date` would change the day.
describe('a pure date (YYYY-MM-DD) does not shift by timezone', () => {
  it('formats by string slice, without Date', () => {
    expect(dataCurta('2026-12-31')).toBe('31/12');
    expect(dataCurta('2026-01-01')).toBe('01/01');
    expect(dataLonga('2026-12-31')).toBe('31/12/2026');
  });
  it('empty, null and garbage become a dash', () => {
    expect(dataCurta(null)).toBe('—');
    expect(dataCurta('')).toBe('—');
    expect(dataCurta('ontem')).toBe('—');
    expect(dataLonga(undefined)).toBe('—');
  });
});

describe('ISO instant in Brasília', () => {
  it('aplica o offset -3h na virada do dia', () => {
    // 09/04 01:30 UTC is still 09/03 22:30 in Brasília.
    expect(instanteCurto('2026-09-04T01:30:00.000Z')).toBe('03/09');
    // The comma between date and time comes from Intl's pt-BR format (what
    // toLocaleString already produced); what matters here is that the day does not slip.
    expect(instanteLongo('2026-09-04T01:30:00.000Z')).toBe('03/09/2026, 22:30');
  });
  it('null becomes a dash; an invalid ISO comes back raw in the long format', () => {
    expect(instanteCurto(null)).toBe('—');
    expect(instanteCurto('nada')).toBe('—');
    expect(instanteLongo('nada')).toBe('nada');
  });
});
