import { describe, expect, it } from 'vitest';
import { matchLiveRows, type StoredEdition } from './live-levels';
import { calendarPublishedOn, newestCalendarFirst } from './calendar-pdf-discovery';

const edition = (slug: string, city: string, startDate: string, level: string, codes: string[] = []): StoredEdition => ({
  editionId: slug,
  slug,
  name: city,
  city,
  startDate,
  level: `Challenger ${level}`,
  codes,
});

describe('matchLiveRows', () => {
  const editions = [
    edition('pune-pune', 'Pune', '2027-02-15', '50', ['7100']),
    edition('pune-2', 'Pune 2', '2027-02-22', '50'),
    edition('cuernavaca', 'Cuernavaca', '2027-03-15', '75', ['6963']),
    edition('alicante', 'Alicante', '2027-03-22', '100'),
  ];

  it('reports both Punes moving to 75, each on its own week', () => {
    const { changes } = matchLiveRows(
      [
        { id: '7100', city: 'Pune', date: '2027-02-15', level: '75' },
        { id: '3209', city: 'Pune', date: '2027-02-22', level: '75' },
      ],
      editions
    );
    expect(changes.map((c) => [c.slug, c.to])).toEqual([
      ['pune-pune', 'Challenger 75'],
      ['pune-2', 'Challenger 75'],
    ]);
  });

  it('follows the tournament code when the feed uses another place name', () => {
    const result = matchLiveRows([{ id: '6963', city: 'Morelos', date: '2027-03-15', level: '75' }], editions);
    expect(result.matched).toHaveLength(1);
    expect(result.changes).toEqual([]);
  });

  it('leaves a level alone when the feed has none, and only reports unknown events', () => {
    const result = matchLiveRows(
      [
        { id: '2955', city: 'Alicante', date: '2027-03-22', level: '0' },
        { id: '3055', city: 'Soma Bay', date: '2027-02-15', level: '50' },
      ],
      editions
    );
    expect(result.changes).toEqual([]);
    expect(result.unknownLevel.map((r) => r.city)).toEqual(['Alicante']);
    expect(result.notOnSite.map((r) => r.city)).toEqual(['Soma Bay']);
  });
});

describe('calendar publish dates', () => {
  const zone = 'https://rsc.atppz.com/-/media/atp-player-zone/pdf-files/calendars/2027/20261211_2027_combined_calendar.pdf';
  const tour = 'https://www.atptour.com/-/media/files/calendar-pdfs/2027/2027-atp-challenger-calendar-as-of-22-december-2026.pdf';

  it('reads both filename styles and puts the newest first', () => {
    expect(calendarPublishedOn(zone)).toBe('2026-12-11');
    expect(calendarPublishedOn(tour)).toBe('2026-12-22');
    expect(calendarPublishedOn('https://www.atppz.com/')).toBeNull();
    expect(newestCalendarFirst([zone, tour])).toEqual([tour, zone]);
  });
});
