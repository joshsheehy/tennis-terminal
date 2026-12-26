// A Challenger's category can change after the calendar PDF is printed: Pune 2027 went from two 50s to two
// 75s while every PDF still said 50. ATP's live calendar (atptour.com/en/-/tournaments/calendar/challenger)
// has the change first. A level confirmed there is remembered, with the day it was last seen, and no calendar
// file published on or before that day may overwrite it.
//
// The feed refuses scripts (403), so the daily cloud routine reads it and posts what it saw to
// /api/confirm-live-levels (through agent-ops.yml). That route only changes levels: it never creates, hides
// or moves a tournament.

export const LIVE_LEVELS = ['50', '75', '100', '125', '175'];
/** More changes than this in one read is far likelier a misread than real news. */
export const MAX_LEVEL_CHANGES = 8;
const MATCH_DAYS = 6;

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

const key = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\bst\.?\s/g, 'saint ')
    .replace(/[^a-z]+/g, '');

const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;

export function matchLiveRows(rows: LiveRow[], editions: StoredEdition[]) {
  const matched: Array<{ row: LiveRow; edition: StoredEdition }> = [];
  const notOnSite: LiveRow[] = [];
  const unknownLevel: LiveRow[] = [];
  const used = new Set<string>();

  // Code matches first, so a name fallback can never take an edition a code points at.
  const byCode = (row: LiveRow, e: StoredEdition) => e.codes.includes(row.id);
  const byName = (row: LiveRow, e: StoredEdition) => {
    const city = key(row.city);
    return city.length > 2 && [e.city, e.name].some((v) => key(v).startsWith(city) || (key(v).length > 3 && city.startsWith(key(v))));
  };

  const pending: LiveRow[] = [];
  for (const [test, source, rest] of [
    [byCode, rows, pending],
    [byName, pending, notOnSite],
  ] as const) {
    for (const row of source) {
      const [best] = editions
        .filter((e) => !used.has(e.editionId) && days(e.startDate, row.date) <= MATCH_DAYS && test(row, e))
        .sort((a, b) => days(a.startDate, row.date) - days(b.startDate, row.date));
      if (!best) {
        rest.push(row);
        continue;
      }
      used.add(best.editionId);
      // The feed prints 0 for a category it has not set.
      if (LIVE_LEVELS.includes(row.level)) matched.push({ row, edition: best });
      else unknownLevel.push(row);
    }
  }

  const changes = matched
    .filter(({ row, edition }) => edition.level !== `Challenger ${row.level}`)
    .map(({ row, edition }) => ({ slug: edition.slug, startDate: edition.startDate, from: edition.level, to: `Challenger ${row.level}` }));

  return { matched, changes, notOnSite, unknownLevel };
}
