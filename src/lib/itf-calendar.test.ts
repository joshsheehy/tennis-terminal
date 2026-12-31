import { describe, expect, it } from 'vitest';
import {
  buildItfCalendarUrl,
  isParseFailure,
  parseItfCalendarItem,
  parseItfCalendarResponse,
  staleSweepVerdict,
} from './itf-calendar';

const monastir = {
  tournamentKey: 'abc-123',
  tournamentName: 'M15 Monastir',
  tournamentLink: '/en/tournament/m15-monastir/tun/2026/m-itf-tun-2026-042/',
  startDate: '2026-06-15T00:00:00',
  endDate: '2026-06-21T00:00:00',
  location: 'Monastir',
  hostNation: 'Tunisia',
  surfaceDesc: 'Hard',
  category: 'M15',
};

describe('parseItfCalendarItem', () => {
  it('parses a standard men\'s 15K item', () => {
    const result = parseItfCalendarItem(monastir, 2026);
    if (isParseFailure(result)) throw new Error(result.reason);
    expect(result.slug).toBe('itf-m15-monastir-2026-06-15');
    expect(result.name).toBe('M15 Monastir');
    expect(result.city).toBe('Monastir');
    expect(result.country).toBe('Tunisia');
    expect(result.level).toBe('ITF M15');
    expect(result.surface).toBe('Hard');
    expect(result.indoor).toBe(false);
    expect(result.start_date).toBe('2026-06-15');
    expect(result.end_date).toBe('2026-06-21');
    expect(result.week).toBe(24); // 2026 season starts Mon Jan 5
    expect(result.source_url).toBe(
      'https://www.itftennis.com/en/tournament/m15-monastir/tun/2026/m-itf-tun-2026-042/'
    );
  });

  it('tolerates alternate field names, recovers city from the name, splits indoor surfaces', () => {
    const result = parseItfCalendarItem(
      {
        Name: 'M25 Helsinki',
        DateFrom: '2026-02-02',
        DateTo: '2026-02-08',
        NationName: 'Finland',
        Surface: 'Clay - Indoor',
        TournamentCategory: '25',
      },
      2026
    );
    if (isParseFailure(result)) throw new Error(result.reason);
    expect(result.slug).toBe('itf-m25-helsinki-2026-02-02');
    expect(result.city).toBe('Helsinki'); // recovered from "M25 Helsinki"
    expect(result.level).toBe('ITF M25');
    expect(result.surface).toBe('Clay');
    expect(result.indoor).toBe(true);
    expect(result.week).toBe(5);
  });

  it('keeps December events in their own season with end-of-season weeks', () => {
    const result = parseItfCalendarItem(
      { tournamentName: 'M15 Antalya', startDate: '2026-12-14', location: 'Antalya', hostNation: 'Turkey', category: 'M15', surfaceDesc: 'Clay' },
      2026
    );
    if (isParseFailure(result)) throw new Error(result.reason);
    expect(result.year).toBe(2026);
    expect(result.week).toBe(50);
  });

  it('falls back to the name when category fields are missing', () => {
    const result = parseItfCalendarItem(
      { tournamentName: 'M25 Lisbon', startDate: '2026-03-09', hostNation: 'Portugal' },
      2026
    );
    if (isParseFailure(result)) throw new Error(result.reason);
    expect(result.level).toBe('ITF M25');
    expect(result.surface).toBe('Unknown');
  });

  it('keeps a late-December opener in the year it starts in, not the next season', () => {
    // "M25 Marrakech, 29 Dec to 04 Jan 2026" belongs to 2025's last week; the 2026 request skips it so
    // it is stored once, on its own week, instead of also landing on 2026 week 1.
    const opener = { tournamentName: 'M25 Marrakech', startDate: '2025-12-29T00:00:00', location: 'Marrakech', hostNation: 'Morocco', category: 'M25', surfaceDesc: 'Clay' };
    expect(isParseFailure(parseItfCalendarItem(opener, 2026))).toBe(true);
    const result = parseItfCalendarItem(opener, 2025);
    if (isParseFailure(result)) throw new Error(result.reason);
    expect(result.year).toBe(2025);
    expect(result.start_date).toBe('2025-12-29');
  });

  it('rejects items without a name or with bad/out-of-season dates', () => {
    expect(isParseFailure(parseItfCalendarItem({ startDate: '2026-06-15' }, 2026))).toBe(true);
    expect(isParseFailure(parseItfCalendarItem({ tournamentName: 'M15 X', startDate: 'soon' }, 2026))).toBe(true);
    expect(isParseFailure(parseItfCalendarItem({ tournamentName: 'M15 X', startDate: '2025-12-20' }, 2026))).toBe(true);
    expect(isParseFailure(parseItfCalendarItem({ tournamentName: 'M15 X', startDate: '2027-01-04' }, 2026))).toBe(true);
  });
});

describe('parseItfCalendarResponse', () => {
  it('accepts items/totalItems in any casing and bare arrays', () => {
    expect(parseItfCalendarResponse({ items: [monastir], totalItems: 900 })).toEqual({
      totalItems: 900,
      items: [monastir],
    });
    expect(parseItfCalendarResponse({ Items: [monastir], TotalItems: '900' }).totalItems).toBe(900);
    expect(parseItfCalendarResponse([monastir]).items).toHaveLength(1);
  });

  it('throws a descriptive error on unknown shapes', () => {
    expect(() => parseItfCalendarResponse({ foo: 1 })).toThrow(/Unrecognized ITF calendar response/);
  });
});

describe('each week of the new year boundary keeps its own week', () => {
  const dec28 = { ...monastir, startDate: '2026-12-28T00:00:00', endDate: '2027-01-03T00:00:00' };
  const jan4 = { ...monastir, startDate: '2027-01-04T00:00:00', endDate: '2027-01-10T00:00:00' };

  it('stores M15 Monastir 28 Dec once, as 2026 week 52 (the 2027 request skips it)', () => {
    // Both seasons' requests return this week; it used to be stored under each (2026 wk 52 and 2027 wk 1).
    const in2026 = parseItfCalendarItem(dec28, 2026);
    expect(isParseFailure(in2026) ? null : [in2026.year, in2026.week]).toEqual([2026, 52]);
    expect(isParseFailure(parseItfCalendarItem(dec28, 2027))).toBe(true);
  });

  it('puts M15 Monastir 4 Jan on 2027 week 1, a different week from 28 Dec', () => {
    const r = parseItfCalendarItem(jan4, 2027);
    expect(isParseFailure(r) ? null : [r.year, r.week]).toEqual([2027, 1]);
  });
});

describe('staleSweepVerdict', () => {
  it('lets a full refresh hide the few rows it did not return', () => {
    expect(staleSweepVerdict(100, 95).ok).toBe(true);
    expect(staleSweepVerdict(0, 0).ok).toBe(true);
  });

  it('refuses when the sync touched nothing or only part of the window', () => {
    expect(staleSweepVerdict(100, 0).ok).toBe(false);
    expect(staleSweepVerdict(100, 60).ok).toBe(false);
    expect(staleSweepVerdict(100, 79).ok).toBe(false);
  });
});

describe('buildItfCalendarUrl', () => {
  it('targets the GetCalendar API with the season window and circuit', () => {
    const url = buildItfCalendarUrl(2026, 'MT', 100, 100);
    expect(url).toContain('itftennis.com/tennis/api/TournamentApi/GetCalendar');
    expect(url).toContain('circuitCode=MT');
    expect(url).toContain('dateFrom=2026-01-01');
    expect(url).toContain('dateTo=2026-12-31');
    expect(url).toContain('skip=100');
  });
});

describe('called-off ITF events', () => {
  it('leaves out an event ITF marks as postponed or cancelled', () => {
    for (const tournamentName of ['M25 Oslo (Postponed)', 'M15 Antalya (Cancelled)']) {
      const result = parseItfCalendarItem({ tournamentName, startDate: '2027-01-04' }, 2027);
      expect(isParseFailure(result)).toBe(true);
    }
  });
});
