// ATP's website is the first source for the calendar. A Challenger's category can change after the PDF is
// printed (Pune 2027 went from two 50s to two 75s while every PDF still said 50), and so can dates and
// whether an event happens at all.
//
// The live feeds refuse scripts (403), so a daily cloud routine reads them and posts what it saw to
// /api/confirm-live-levels (through agent-ops.yml). Everything decided from those rows is decided here.
// Levels apply at once. Adding, moving, cancelling and restoring wait for a second complete read on a later
// day (see live-check-store.ts). Cancelling hides an event; nothing is ever deleted.

import { getAtpEditionYearForStartDate } from './atp-week';

export type Calendar = 'challenger' | 'tour';
export const CALENDARS: Calendar[] = ['challenger', 'tour'];

export const LIVE_LEVELS: Record<Calendar, Record<string, string>> = {
  challenger: { 50: 'Challenger 50', 75: 'Challenger 75', 100: 'Challenger 100', 125: 'Challenger 125', 175: 'Challenger 175' },
  // The tour feed carries the level in Type, not EventTypeDetail.
  tour: { 250: 'ATP 250', 500: 'ATP 500', 1000: 'ATP 1000', GS: 'Grand Slam' },
};

/** A finished event keeps the level and date it was played with. */
export const PAST_DAYS = 6;
/** Sunday, Tuesday and Wednesday starts are normal against our Monday dates. */
export const DATE_TOLERANCE_DAYS = 3;
const TEAM_EVENTS = ['UC', 'LVR'];
/** How far a PDF's date can be from ATP's for the two to still be the same event in the same city. */
const SHIFT_DAYS = 28;

export type LiveRow = {
  id: string;
  city: string;
  date: string;
  level: string;
  surface?: string;
  indoor?: string;
  country?: string;
  name?: string;
};
export type StoredEdition = {
  editionId: string;
  slug: string;
  name: string;
  city: string;
  startDate: string;
  level: string;
  year: number;
  held: boolean;
  /** The live feed Id this edition was last matched to. */
  liveId?: string | null;
  /** ProTennisLive codes this tournament has used in any season; the live feed's Id is the same number. */
  codes: string[];
};

export type Action = { key: string; text: string } & (
  | { kind: 'level'; edition: StoredEdition; row: LiveRow; to: string }
  | { kind: 'move'; edition: StoredEdition; row: LiveRow; to: string }
  | { kind: 'cancel'; edition: StoredEdition }
  | { kind: 'restore'; edition: StoredEdition; row: LiveRow }
  | { kind: 'add'; row: LiveRow; date: string; level: string; surface: string; indoor: boolean; country: string }
);
/** Something ATP shows that cannot be applied yet. */
export type Finding = { key: string; kind: 'missing' | 'moved'; text: string };

export const cityKey = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\bst\.?\s/g, 'saint ')
    .replace(/[^a-z]+/g, '');

const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
const addDays = (date: string, n: number) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);
const month = (date: string) => date.slice(0, 7);

/** ATP's first day of play as we write it: the Monday of the week, except a 1000 or Slam that starts midweek. */
export function siteDate(atpDate: string, level: string) {
  const day = new Date(`${atpDate}T00:00:00Z`).getUTCDay();
  if (day === 0) return addDays(atpDate, 1);
  if ((day === 2 || day === 3) && level !== 'ATP 1000' && level !== 'Grand Slam') return addDays(atpDate, 1 - day);
  return atpDate;
}

const COUNTRY_NAMES: Record<string, string> = {
  usa: 'United States',
  'u.s.a.': 'United States',
  'united states of america': 'United States',
  'united kingdom': 'Great Britain',
  uk: 'Great Britain',
  england: 'Great Britain',
  korea: 'South Korea',
  'republic of korea': 'South Korea',
  czechia: 'Czech Republic',
  'slovak republic': 'Slovakia',
  türkiye: 'Turkey',
  turkiye: 'Turkey',
  'russian federation': 'Russia',
  'viet nam': 'Vietnam',
};
export const siteCountry = (value: string) => COUNTRY_NAMES[value.trim().toLowerCase()] ?? value.trim();

/** Surface as the site stores it, or null when the row does not say. */
export function siteSurface(row: LiveRow) {
  const indoor = /^i/i.test(row.indoor ?? '');
  const surface = /clay/i.test(row.surface ?? '') ? 'Clay' : /grass/i.test(row.surface ?? '') ? 'Grass' : /hard/i.test(row.surface ?? '') ? 'Hard' : null;
  if (!surface) return null;
  return { surface: surface === 'Hard' && indoor ? 'Indoor Hard' : surface, indoor };
}

/** Months where fewer events were read than ATP says the month holds, and the months read in full. */
export function monthCoverage(rows: LiveRow[], months: Record<string, number>) {
  const complete: string[] = [];
  const short: string[] = [];
  for (const [m, expected] of Object.entries(months)) {
    const read = new Set(rows.filter((r) => month(r.date) === m).map((r) => `${r.id}|${r.date}`)).size;
    if (read >= expected) complete.push(m);
    else short.push(`${m} (${read} of ${expected})`);
  }
  return { complete, short };
}

export function compareLiveCalendar(input: {
  calendar: Calendar;
  rows: LiveRow[];
  /** ATP's own event count per month, e.g. { "2027-01": 18 }. */
  months: Record<string, number>;
  editions: StoredEdition[];
  today: string;
}) {
  const { calendar, editions, today } = input;
  const levels = LIVE_LEVELS[calendar];
  // Counted before past rows are dropped: ATP's monthly counts include finished events.
  const coverage = monthCoverage(input.rows, input.months);
  // Team events count towards ATP's monthly totals but are not tournaments we list.
  const rows = input.rows.filter((r) => !TEAM_EVENTS.includes(r.level));
  // Finished events are matched like any other and only then ignored. Dropping them first would report an
  // event as missing when our date and ATP's fall on different sides of the cutoff.
  const current = (row: LiveRow) => row.date >= addDays(today, -PAST_DAYS);
  // The feed stops part way through the season. A month it has just opened can match its own count while
  // holding only the first week, so nothing after the last row is judged absent.
  const lastListed = input.rows.reduce((last, r) => (r.date > last ? r.date : last), '');
  const complete = coverage.short.length === 0 && coverage.complete.length > 0;

  const byStamp = (row: LiveRow, e: StoredEdition) => e.liveId === row.id;
  const byCode = (row: LiveRow, e: StoredEdition) => e.codes.includes(row.id);
  const byName = (row: LiveRow, e: StoredEdition) => {
    const city = cityKey(row.city);
    return city.length > 2 && [e.city, e.name].some((v) => cityKey(v).startsWith(city) || (cityKey(v).length > 3 && city.startsWith(cityKey(v))));
  };

  // Listed events before hidden ones, then the surest identity first, so a name can never take an edition an
  // Id points at. An Id can follow an event that moved by months; a city name cannot (Soma Bay has two events
  // a week apart).
  const matched: Array<{ row: LiveRow; edition: StoredEdition; sure: boolean }> = [];
  const used = new Set<string>();
  let unmatched = rows;
  for (const held of [true, false]) {
    for (const [test, reach, sure] of [
      [byStamp, 200, true],
      [byCode, 90, true],
      [byName, 6, false],
    ] as const) {
      const rest: LiveRow[] = [];
      for (const row of unmatched) {
        const [best] = editions
          .filter((e) => e.held === held && !used.has(e.editionId) && !e.level.includes('Qualifying'))
          .filter((e) => days(e.startDate, row.date) <= reach && test(row, e))
          .sort((a, b) => days(a.startDate, row.date) - days(b.startDate, row.date));
        if (!best) {
          rest.push(row);
          continue;
        }
        used.add(best.editionId);
        matched.push({ row, edition: best, sure });
      }
      unmatched = rest;
    }
  }

  const actions: Action[] = [];
  const findings: Finding[] = [];
  const label = (e: StoredEdition) => `${e.name}, ${e.startDate}`;

  for (const { row, edition, sure } of matched.filter((m) => current(m.row))) {
    // The feed prints 0 for a category it has not set.
    const level = levels[row.level];
    if (!edition.held) {
      actions.push({ kind: 'restore', edition, row, key: `${calendar}|restore|${edition.slug}|${edition.startDate}`, text: `Back on the site: ${label(edition)}` });
      continue;
    }
    if (level && level !== edition.level) {
      actions.push({
        kind: 'level',
        edition,
        row,
        to: level,
        key: `${calendar}|level|${edition.slug}|${level}`,
        text: `Level changed: ${label(edition)}, ${edition.level} → ${level}`,
      });
    }
    const to = siteDate(row.date, level ?? edition.level);
    if (days(row.date, edition.startDate) <= DATE_TOLERANCE_DAYS || days(to, edition.startDate) === 0) continue;
    // A name alone is not enough to move an event, a Slam is never moved on its own, nor is one moved into
    // another season.
    if (!sure || edition.startDate < today || level === 'Grand Slam' || getAtpEditionYearForStartDate(to, edition.year) !== edition.year) {
      findings.push({ key: `${calendar}|moved|${edition.slug}|${row.date}`, kind: 'moved', text: `Date differs: ${label(edition)} here, ${row.date} at ATP` });
      continue;
    }
    actions.push({ kind: 'move', edition, row, to, key: `${calendar}|move|${edition.slug}|${to}`, text: `Moved: ${edition.name}, ${edition.startDate} → ${to}` });
  }

  for (const row of unmatched.filter(current)) {
    const level = levels[row.level];
    const surface = siteSurface(row);
    const key = `${calendar}|add|${row.id}|${month(row.date)}`;
    const what = `${row.city}, ${row.date}, ${level ?? 'no category yet'}`;
    // A category, surface and country are all needed before an event goes on the site.
    if (!level || level === 'Grand Slam' || !surface || !row.country?.trim()) {
      findings.push({ key: `${calendar}|missing|${row.id}|${month(row.date)}`, kind: 'missing', text: `On ATP's calendar, not yet on the site: ${what}` });
      continue;
    }
    // A PDF can list an event months before the website does, on another date. Adding it again would leave
    // two, so a listed event in the same city that nothing else claims is taken to be this one.
    const shifted = editions.filter(
      (e) => e.held && !e.liveId && !used.has(e.editionId) && !e.level.includes('Qualifying') && days(e.startDate, row.date) <= SHIFT_DAYS && byName(row, e)
    );
    if (shifted.length) {
      for (const e of shifted) used.add(e.editionId);
      const [e] = shifted;
      const to = siteDate(row.date, level);
      // Only once the website has been read past the old date is it certain there is no event left there.
      const covered = e.startDate <= lastListed && coverage.complete.includes(month(e.startDate));
      if (shifted.length === 1 && covered && e.startDate >= today && getAtpEditionYearForStartDate(to, e.year) === e.year) {
        actions.push({ kind: 'move', edition: e, row, to, key: `${calendar}|move|${e.slug}|${to}`, text: `Moved: ${e.name}, ${e.startDate} → ${to}` });
      } else {
        findings.push({ key: `${calendar}|missing|${row.id}|${month(row.date)}`, kind: 'missing', text: `Held back, may be ${label(e)} on a new date: ${what}` });
      }
      continue;
    }
    actions.push({ kind: 'add', row, level, ...surface, country: siteCountry(row.country), date: siteDate(row.date, level), key, text: `Added: ${what}` });
  }

  // Absence only means something for a month read in full. Qualifying weeks are our own rows, not ATP's.
  for (const e of editions) {
    if (!e.held || used.has(e.editionId) || e.level.includes('Qualifying') || e.level === 'Grand Slam') continue;
    if (e.startDate <= today || e.startDate > lastListed || !coverage.complete.includes(month(e.startDate))) continue;
    actions.push({ kind: 'cancel', edition: e, key: `${calendar}|cancel|${e.slug}|${e.startDate}`, text: `Cancelled, no longer on ATP's calendar: ${label(e)}` });
  }

  return {
    confirmed: matched.filter(({ row, edition }) => current(row) && edition.held),
    actions,
    findings,
    shortMonths: coverage.short,
    complete,
    unknownLevel: matched.filter(({ row }) => current(row) && !levels[row.level]).map(({ row }) => `${row.city} ${row.date}`),
  };
}
