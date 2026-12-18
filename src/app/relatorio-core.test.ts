import { describe, expect, it } from 'vitest';
import { dueReports, jidOfPhone, localMoment, type ReportGroup } from './relatorio-core';

function group(over: Partial<ReportGroup['report']> = {}, watch = true): ReportGroup {
  return {
    id: 'g@g.us',
    name: 'Team',
    watch,
    report: {
      enabled: true,
      time: '17:00',
      timezone: 'Asia/Jakarta',
      days: [0, 1, 2, 3, 4, 5, 6],
      recipients: ['6281234567890'],
      skipIfEmpty: true,
      ...over,
    },
  };
}

// 2026-12-18 is a Friday. 10:00Z = 17:00 WIB.
const AT_17 = Date.parse('2026-12-18T10:00:00Z');

describe('localMoment', () => {
  it('reads day, minutes and weekday in the zone', () => {
    expect(localMoment(AT_17, 'Asia/Jakarta')).toEqual({ day: '2026-12-18', minutes: 1020, weekday: 5 });
    // 18:30Z is already the next day in WIB (01:30).
    expect(localMoment(Date.parse('2026-12-18T18:30:00Z'), 'Asia/Jakarta').day).toBe('2026-12-19');
  });
});

describe('dueReports', () => {
  it('is due at the scheduled time and reports that local day', () => {
    expect(dueReports([group()], AT_17)).toEqual([{ group: group(), day: '2026-12-18' }]);
  });

  it('waits before the time and gives up after the catch-up window', () => {
    expect(dueReports([group()], AT_17 - 60_000)).toHaveLength(0);
    expect(dueReports([group()], AT_17 + 119 * 60_000)).toHaveLength(1);
    expect(dueReports([group()], AT_17 + 121 * 60_000)).toHaveLength(0);
  });

  it('sends once per day', () => {
    expect(dueReports([group({ lastSentDay: '2026-12-18' })], AT_17)).toHaveLength(0);
    expect(dueReports([group({ lastSentDay: '2026-12-17' })], AT_17)).toHaveLength(1);
  });

  it('respects weekdays, monitoring, enabled flag and recipients', () => {
    expect(dueReports([group({ days: [1, 2] })], AT_17)).toHaveLength(0); // Friday not allowed
    expect(dueReports([group({}, false)], AT_17)).toHaveLength(0);
    expect(dueReports([group({ enabled: false })], AT_17)).toHaveLength(0);
    expect(dueReports([group({ recipients: [] })], AT_17)).toHaveLength(0);
  });

  it('uses each group time zone (WIT is 2 h ahead of WIB)', () => {
    const wit = group({ timezone: 'Asia/Jayapura' }); // 17:00 WIT = 08:00Z
    expect(dueReports([wit], Date.parse('2026-12-18T08:00:00Z'))).toHaveLength(1);
    expect(dueReports([wit], AT_17)).toHaveLength(1); // 19:00 WIT, still inside the 2 h window
    expect(dueReports([wit], AT_17 + 30 * 60_000)).toHaveLength(0);
  });
});

describe('jidOfPhone', () => {
  it('builds a user JID from digits', () => {
    expect(jidOfPhone('+62 812-3456-7890')).toBe('6281234567890@s.whatsapp.net');
    expect(jidOfPhone('0812-3456-7890')).toBe('6281234567890@s.whatsapp.net');
    expect(jidOfPhone('62 0812 3456 7890')).toBe('6281234567890@s.whatsapp.net');
    expect(jidOfPhone('14155550123')).toBe('14155550123@s.whatsapp.net');
  });
});
