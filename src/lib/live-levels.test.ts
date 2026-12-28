import { describe, expect, it } from 'vitest';
import { compareLiveCalendar, monthCoverage, siteDate, type Calendar, type LiveRow, type StoredEdition } from './live-levels';
import { calendarPublishedOn, newestCalendarFirst } from './calendar-pdf-discovery';

const edition = (slug: string, city: string, startDate: string, level: string, codes: string[] = [], over: Partial<StoredEdition> = {}): StoredEdition => ({
  editionId: `${slug}@${startDate}`,
  slug,
  name: city,
  city,
  startDate,
  level,
  year: 2027,
  held: true,
  codes,
  ...over,
});
const row = (id: string, city: string, date: string, level: string, more: Partial<LiveRow> = {}): LiveRow => ({ id, city, date, level, ...more });
const full = { surface: 'Hard', indoor: 'Outdoor', country: 'India' };

const editions = [
  edition('pune-pune', 'Pune', '2027-02-15', 'Challenger 50', ['7100']),
  edition('pune-2', 'Pune 2', '2027-02-22', 'Challenger 50'),
  edition('cuernavaca', 'Cuernavaca', '2027-02-15', 'Challenger 75', ['6963']),
];
const rows = [row('7100', 'Pune', '2027-02-15', '75'), row('3209', 'Pune', '2027-02-22', '75'), row('6963', 'Morelos', '2027-02-15', '75')];
const run = (over: { rows?: LiveRow[]; editions?: StoredEdition[]; months?: Record<string, number>; today?: string; calendar?: Calendar } = {}) =>
  compareLiveCalendar({ calendar: 'challenger', rows, editions, months: { '2027-02': 3 }, today: '2026-12-27', ...over });
const kinds = (result: ReturnType<typeof run>) => result.actions.map((a) => [a.kind, a.kind === 'add' ? a.row.city : a.edition.slug]);
const one = (rows: LiveRow[], stored: StoredEdition[], over: Parameters<typeof run>[0] = {}) =>
  run({ rows, editions: stored, months: { [rows[0]?.date.slice(0, 7) ?? '2027-02']: rows.length }, ...over });

describe('compareLiveCalendar', () => {
  it('moves both Punes to 75 and follows a code under another place name', () => {
    const result = run();
    expect(kinds(result)).toEqual([
      ['level', 'pune-pune'],
      ['level', 'pune-2'],
    ]);
    expect(result.findings).toEqual([]);
    expect(result.complete).toBe(true);
  });

  it('marks a short month as incomplete and draws no conclusion from what is absent', () => {
    const result = run({ rows: rows.slice(0, 2) });
    expect(result.shortMonths).toEqual(['2027-02 (2 of 3)']);
    expect(kinds(result).filter(([k]) => k === 'cancel')).toEqual([]);
  });

  it('is never complete without ATP month counts', () => {
    expect(run({ months: {} }).complete).toBe(false);
  });

  it('moves an event it knows by Id, rather than adding one and cancelling another', () => {
    const result = one([row('7100', 'Pune', '2027-03-08', '50')], [editions[0]]);
    expect(result.actions).toMatchObject([{ kind: 'move', to: '2027-03-08' }]);
  });

  it('will not move an event on a name alone', () => {
    const result = one([row('1', 'Pune', '2027-02-20', '50')], [edition('pune-pune', 'Pune', '2027-02-15', 'Challenger 50')]);
    expect(result.actions).toEqual([]);
    expect(result.findings.map((f) => f.kind)).toEqual(['moved']);
  });

  it('cancels what is gone from a fully read month, but not before the feed reaches it', () => {
    const stored = [editions[0], edition('gone', 'Gonetown', '2027-02-15', 'Challenger 50'), edition('later', 'Later', '2027-02-22', 'Challenger 50')];
    expect(kinds(one([row('7100', 'Pune', '2027-02-15', '50')], stored))).toEqual([['cancel', 'gone']]);
  });

  it('restores a hidden event ATP lists, preferring a listed one when both fit', () => {
    const hidden = edition('old', 'Pune', '2027-02-15', 'Challenger 50', ['7100'], { held: false });
    expect(kinds(one([row('7100', 'Pune', '2027-02-15', '50')], [hidden]))).toEqual([['restore', 'old']]);
    expect(kinds(one([row('7100', 'Pune', '2027-02-15', '50')], [hidden, editions[0]]))).toEqual([]);
  });

  it('adds a new event once it has a category, surface and country', () => {
    const result = one([row('3055', 'Soma Bay', '2027-02-14', '50', { ...full, country: 'USA', indoor: 'Indoor' })], []);
    expect(result.actions).toMatchObject([{ kind: 'add', date: '2027-02-15', level: 'Challenger 50', surface: 'Indoor Hard', indoor: true, country: 'United States' }]);
    expect(one([row('3055', 'Soma Bay', '2027-02-15', '50')], []).findings.map((f) => f.kind)).toEqual(['missing']);
    expect(one([row('3055', 'Soma Bay', '2027-02-15', '0', full)], []).actions).toEqual([]);
  });

  it('leaves finished events alone, though ATP still lists and counts them', () => {
    const january = [row('7808', 'Bengaluru', '2027-01-04', '125', full)];
    const result = run({ rows: [...january, ...rows], months: { '2027-01': 1, '2027-02': 3 }, today: '2027-02-10' });
    expect(result.complete).toBe(true);
    expect(kinds(result).map(([k]) => k)).toEqual(['level', 'level']);
  });

  it('does not add a late starter once our earlier date has passed the cutoff', () => {
    const result = one([row('7581', 'Chengdu', '2027-09-22', '250', full)], [edition('chengdu', 'Chengdu', '2027-09-20', 'ATP 250', ['7581'])], {
      calendar: 'tour',
      today: '2027-09-27',
    });
    expect(result.actions).toEqual([]);
  });

  it('judges nothing after the last week the feed lists', () => {
    const result = one([row('1', 'Alpha', '2027-04-05', '50')], [
      edition('alpha', 'Alpha', '2027-04-05', 'Challenger 50'),
      edition('later', 'Later', '2027-04-19', 'Challenger 50'),
    ]);
    expect(result.actions).toEqual([]);
  });

  it('leaves a level alone when the feed has none', () => {
    const result = one([row('7100', 'Pune', '2027-02-15', '0')], [editions[0]]);
    expect(result.actions).toEqual([]);
    expect(result.unknownLevel).toEqual(['Pune 2027-02-15']);
  });

  it('follows a tour level and never moves, adds or cancels a Slam', () => {
    const result = run({
      calendar: 'tour',
      rows: [row('451', 'Doha', '2027-02-15', '500'), row('580', 'Melbourne', '2027-02-17', 'GS', full)],
      editions: [
        edition('doha', 'Doha', '2027-02-15', 'ATP 250'),
        edition('ao', 'Melbourne', '2027-02-18', 'Grand Slam'),
        edition('ao-q', 'Melbourne', '2027-02-11', 'Grand Slam Qualifying'),
        edition('rg', 'Paris', '2027-02-16', 'Grand Slam'),
      ],
      months: { '2027-02': 2 },
    });
    expect(kinds(result)).toEqual([['level', 'doha']]);
  });

  it('counts team events towards the month without listing them', () => {
    const result = run({
      calendar: 'tour',
      rows: [row('9900', 'Perth-Sydney', '2027-01-01', 'UC', full), row('339', 'Brisbane', '2027-01-04', '250')],
      editions: [edition('brisbane', 'Brisbane', '2027-01-04', 'ATP 250')],
      months: { '2027-01': 2 },
    });
    expect(result.complete).toBe(true);
    expect(result.actions).toEqual([]);
  });

  it('moves a PDF event the website shows a week later, instead of adding a second one', () => {
    const stored = [edition('alpha', 'Alpha', '2027-02-08', 'Challenger 50'), editions[0]];
    const result = one([row('1', 'Alpha', '2027-02-15', '50', full), row('7100', 'Pune', '2027-02-15', '50')], stored);
    expect(result.actions).toMatchObject([{ kind: 'move', to: '2027-02-15' }]);
  });

  it('holds back an add while the old date of a likely match is still unread', () => {
    const result = one([row('1', 'Alpha', '2027-02-15', '50', full)], [edition('alpha', 'Alpha', '2027-03-08', 'Challenger 50')]);
    expect(result.actions).toEqual([]);
    expect(result.findings.map((f) => f.kind)).toEqual(['missing']);
  });

  it('does not move an event that has already started', () => {
    const result = one([row('7100', 'Pune', '2027-03-08', '50')], [editions[0]], { today: '2027-02-20' });
    expect(result.actions).toEqual([]);
  });

  it('counts an event once however often it was posted', () => {
    expect(monthCoverage([rows[0], rows[0]], { '2027-02': 2 }).short).toEqual(['2027-02 (1 of 2)']);
  });
});

describe('siteDate', () => {
  it('writes the Monday of the week, except for a midweek 1000 or Slam', () => {
    expect(siteDate('2027-01-17', 'Grand Slam')).toBe('2027-01-18');
    expect(siteDate('2027-09-22', 'ATP 250')).toBe('2027-09-20');
    expect(siteDate('2027-03-03', 'ATP 1000')).toBe('2027-03-03');
    expect(siteDate('2027-08-12', 'ATP 1000')).toBe('2027-08-12');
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
