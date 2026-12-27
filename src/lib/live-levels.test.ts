import { describe, expect, it } from 'vitest';
import { compareLiveCalendar, monthCoverage, type Calendar, type LiveRow, type StoredEdition } from './live-levels';
import { calendarPublishedOn, newestCalendarFirst } from './calendar-pdf-discovery';

const edition = (slug: string, city: string, startDate: string, level: string, codes: string[] = []): StoredEdition => ({
  editionId: `${slug}@${startDate}`,
  slug,
  name: city,
  city,
  startDate,
  level,
  codes,
});
const row = (id: string, city: string, date: string, level: string): LiveRow => ({ id, city, date, level });

const editions = [
  edition('pune-pune', 'Pune', '2027-02-15', 'Challenger 50', ['7100']),
  edition('pune-2', 'Pune 2', '2027-02-22', 'Challenger 50'),
  edition('cuernavaca', 'Cuernavaca', '2027-02-15', 'Challenger 75', ['6963']),
];
const rows = [
  row('7100', 'Pune', '2027-02-15', '75'),
  row('3209', 'Pune', '2027-02-22', '75'),
  row('6963', 'Morelos', '2027-02-15', '75'),
];
const run = (over: { rows?: LiveRow[]; editions?: StoredEdition[]; months?: Record<string, number>; today?: string; calendar?: Calendar } = {}) =>
  compareLiveCalendar({ calendar: 'challenger', rows, editions, months: { '2027-02': 3 }, today: '2026-12-27', ...over });

describe('compareLiveCalendar', () => {
  it('moves both Punes to 75 and follows a code under another place name', () => {
    const result = run();
    expect(result.changes.map((c) => [c.slug, c.to])).toEqual([
      ['pune-pune', 'Challenger 75'],
      ['pune-2', 'Challenger 75'],
    ]);
    expect(result.findings).toEqual([]);
    expect(result.complete).toBe(true);
  });

  it('marks a short month as incomplete and draws no conclusion from what is absent', () => {
    const result = run({ rows: rows.slice(0, 2) });
    expect(result.complete).toBe(false);
    expect(result.shortMonths).toEqual(['2027-02 (2 of 3)']);
    expect(result.findings).toEqual([]);
  });

  it('is never complete without ATP month counts', () => {
    expect(run({ months: {} }).complete).toBe(false);
  });

  it('reports an event ATP moved by a week as moved, not as missing and dropped', () => {
    const result = run({ rows: [row('7100', 'Pune', '2027-02-22', '50')], editions: [editions[0]], months: { '2027-02': 1 } });
    expect(result.findings.map((f) => f.kind)).toEqual(['moved']);
  });

  it('allows a Sunday or Wednesday start', () => {
    const result = run({ rows: [row('7100', 'Pune', '2027-02-17', '50')], editions: [editions[0]], months: { '2027-02': 1 } });
    expect(result.findings).toEqual([]);
  });

  it('reports a dropped event and a missing one', () => {
    const result = run({ rows: [rows[0], rows[1], row('3055', 'Soma Bay', '2027-02-15', '50')] });
    expect(result.findings.map((f) => f.kind).sort()).toEqual(['dropped', 'missing']);
  });

  it('says nothing about finished events, though ATP still lists and counts them', () => {
    const january = [row('7808', 'Bengaluru', '2027-01-04', '125')];
    const result = run({ rows: [...january, ...rows], months: { '2027-01': 1, '2027-02': 3 }, today: '2027-02-10' });
    expect(result.complete).toBe(true);
    expect(result.findings).toEqual([]);
  });

  it('leaves a level alone when the feed has none', () => {
    const result = run({ rows: [row('7100', 'Pune', '2027-02-15', '0')], editions: [editions[0]], months: { '2027-02': 1 } });
    expect(result.changes).toEqual([]);
    expect(result.unknownLevel).toEqual(['Pune 2027-02-15']);
  });

  it('follows a tour level from 250 to 500 and keeps quiet about our qualifying rows', () => {
    const result = run({
      calendar: 'tour',
      rows: [row('451', 'Doha', '2027-02-15', '500'), row('580', 'Melbourne', '2027-02-17', 'GS')],
      editions: [
        edition('doha', 'Doha', '2027-02-15', 'ATP 250'),
        edition('ao', 'Melbourne', '2027-02-18', 'Grand Slam'),
        edition('ao-q', 'Melbourne', '2027-02-11', 'Grand Slam Qualifying'),
      ],
      months: { '2027-02': 2 },
    });
    expect(result.changes.map((c) => [c.slug, c.to])).toEqual([['doha', 'ATP 500']]);
    expect(result.findings).toEqual([]);
  });

  it('counts team events towards the month without reporting them', () => {
    const result = run({
      calendar: 'tour',
      rows: [row('9900', 'Perth-Sydney', '2027-01-01', 'UC'), row('339', 'Brisbane', '2027-01-04', '250')],
      editions: [edition('brisbane', 'Brisbane', '2027-01-04', 'ATP 250')],
      months: { '2027-01': 2 },
    });
    expect(result.complete).toBe(true);
    expect(result.findings).toEqual([]);
  });

  it('does not call a late starter missing once our earlier date has passed the cutoff', () => {
    const result = run({
      calendar: 'tour',
      rows: [row('7581', 'Chengdu', '2027-09-22', '250')],
      editions: [edition('chengdu', 'Chengdu', '2027-09-20', 'ATP 250', ['7581'])],
      months: { '2027-09': 1 },
      today: '2027-09-27',
    });
    expect(result.findings).toEqual([]);
  });

  it('judges nothing after the last week the feed lists', () => {
    const result = run({
      rows: [row('1', 'Alpha', '2027-04-05', '50')],
      editions: [edition('alpha', 'Alpha', '2027-04-05', 'Challenger 50'), edition('later', 'Later', '2027-04-19', 'Challenger 50')],
      months: { '2027-04': 1 },
    });
    expect(result.complete).toBe(true);
    expect(result.findings).toEqual([]);
  });

  it('counts an event once however often it was posted', () => {
    expect(monthCoverage([rows[0], rows[0]], { '2027-02': 2 }).short).toEqual(['2027-02 (1 of 2)']);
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
