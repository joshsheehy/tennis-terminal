// ATP's live calendar against ours. A Challenger's category can change after the calendar PDF is printed
// (Pune 2027 went from two 50s to two 75s while every PDF still said 50), and the live calendar has it first.
//
// The live feeds refuse scripts (403), so a daily cloud routine reads them and posts what it saw to
// /api/confirm-live-levels (through agent-ops.yml). Everything decided from those rows is decided here.
// Only levels are ever changed. Moved dates, dropped events and missing events are reported: nothing is
// created, hidden or moved.

export type Calendar = 'challenger' | 'tour';
export const CALENDARS: Calendar[] = ['challenger', 'tour'];

export const LIVE_LEVELS: Record<Calendar, Record<string, string>> = {
  challenger: { 50: 'Challenger 50', 75: 'Challenger 75', 100: 'Challenger 100', 125: 'Challenger 125', 175: 'Challenger 175' },
  // The tour feed carries the level in Type, not EventTypeDetail.
  tour: { 250: 'ATP 250', 500: 'ATP 500', 1000: 'ATP 1000', GS: 'Grand Slam' },
};

/** More changes than this in one read is far likelier a misread than real news. */
export const MAX_LEVEL_CHANGES = 8;
/** A finished event keeps the level it was played at. */
export const PAST_DAYS = 6;
/** Sunday, Tuesday and Wednesday starts are normal against our Monday dates. */
export const DATE_TOLERANCE_DAYS = 3;
const TEAM_EVENTS = ['UC', 'LVR'];
const NAME_MATCH_DAYS = 6;
const CODE_MATCH_DAYS = 90;

export type LiveRow = { id: string; city: string; date: string; level: string };
export type StoredEdition = {
  editionId: string;
  slug: string;
  name: string;
  city: string;
  startDate: string;
  level: string;
  /** ProTennisLive codes this tournament has used in any season; the live feed's Id is the same number. */
  codes: string[];
};
export type Finding = {
  key: string;
  kind: 'missing' | 'moved' | 'dropped';
  text: string;
};

const key = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\bst\.?\s/g, 'saint ')
    .replace(/[^a-z]+/g, '');

const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
const addDays = (date: string, n: number) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);
const month = (date: string) => date.slice(0, 7);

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

  const matched: Array<{ row: LiveRow; edition: StoredEdition }> = [];
  const used = new Set<string>();
  const unmatched: LiveRow[] = [];
  const byCode = (row: LiveRow, e: StoredEdition) => e.codes.includes(row.id);
  const byName = (row: LiveRow, e: StoredEdition) => {
    const city = key(row.city);
    return city.length > 2 && [e.city, e.name].some((v) => key(v).startsWith(city) || (key(v).length > 3 && city.startsWith(key(v))));
  };

  // Code matches first, so a name fallback can never take an edition a code points at. A code can follow an
  // event that moved by weeks; a city name cannot (Soma Bay has two events a week apart).
  const afterCode: LiveRow[] = [];
  for (const [test, reach, source, rest] of [
    [byCode, CODE_MATCH_DAYS, rows, afterCode],
    [byName, NAME_MATCH_DAYS, afterCode, unmatched],
  ] as const) {
    for (const row of source) {
      const [best] = editions
        .filter((e) => !used.has(e.editionId) && !e.level.includes('Qualifying') && days(e.startDate, row.date) <= reach && test(row, e))
        .sort((a, b) => days(a.startDate, row.date) - days(b.startDate, row.date));
      if (!best) {
        rest.push(row);
        continue;
      }
      used.add(best.editionId);
      matched.push({ row, edition: best });
    }
  }

  // The feed prints 0 for a category it has not set.
  const known = matched.filter(({ row }) => current(row) && levels[row.level]);
  const changes = known
    .filter(({ row, edition }) => edition.level !== levels[row.level])
    .map(({ row, edition }) => ({ editionId: edition.editionId, slug: edition.slug, startDate: edition.startDate, from: edition.level, to: levels[row.level] }));

  const findings: Finding[] = [];
  for (const row of unmatched.filter(current)) {
    findings.push({
      key: `${calendar}|missing|${row.id}|${month(row.date)}`,
      kind: 'missing',
      text: `Not on the site: ${row.city}, ${row.date}, ${levels[row.level] ?? 'no category yet'}`,
    });
  }
  for (const { row, edition } of matched.filter((m) => current(m.row))) {
    if (days(row.date, edition.startDate) <= DATE_TOLERANCE_DAYS) continue;
    findings.push({
      key: `${calendar}|moved|${edition.slug}|${row.date}`,
      kind: 'moved',
      text: `Date differs: ${edition.name} is ${edition.startDate} here, ${row.date} at ATP`,
    });
  }
  // Absence only means something for a month read in full. Qualifying weeks are our own rows, not ATP's.
  for (const e of editions) {
    if (used.has(e.editionId) || e.startDate < today || e.startDate > lastListed || e.level.includes('Qualifying')) continue;
    if (!coverage.complete.includes(month(e.startDate))) continue;
    findings.push({
      key: `${calendar}|dropped|${e.slug}|${e.startDate}`,
      kind: 'dropped',
      text: `No longer on ATP's calendar (cancelled?): ${e.name}, ${e.startDate}`,
    });
  }

  return {
    confirmed: known,
    changes,
    findings,
    shortMonths: coverage.short,
    complete: coverage.short.length === 0 && coverage.complete.length > 0,
    unknownLevel: matched.filter(({ row }) => current(row) && !levels[row.level]).map(({ row }) => `${row.city} ${row.date}`),
  };
}
