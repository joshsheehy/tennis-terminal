// The rules of the doubles partner finder, with no database: which weeks are open, when a post expires, what each
// team would have got into, and what each viewer is allowed to see.

import { track } from './ask/entry-filter';
import { deadlinesForEdition, mondayOfWeekUtc } from './entry-deadlines';
import type { ScheduleRow } from './types';

export type Side = 'deuce' | 'ad' | 'either';
export const isSide = (v: unknown): v is Side => v === 'deuce' || v === 'ad' || v === 'either';

/** How a week's doubles entry closes: a set deadline, a Slam's approximate one, or ITF sign-in on site. */
export type Entry = 'deadline' | 'approx' | 'onsite';
export type WeekEvent = { id: string; slug: string; name: string; level: string; country: string | null; closesAt: string; entry: Entry };
export type Week = { week: string; events: WeekEvent[] };

/** Cuts by season for one tournament: the combined number that got a doubles team in. */
/** `qualifying` is the doubles qualifying draw, which only ATP 500s hold. `...Alts`: how far alternates reached. */
export type DoublesHistory = Record<number, { doubles?: number; doublesAlts?: number; qualifying?: number; qualifyingAlts?: number }>;

// Every event two players can enter together. Slam qualifying has no doubles; Finals and team events are not open
// to entry.
const LEVELS = /^(atp (250|500|1000)|grand slam|challenger|itf m)/i;

const ymd = (d: Date) => d.toISOString().slice(0, 10);

export const weekOf = (start: string): string => ymd(mondayOfWeekUtc(new Date(`${start}T00:00:00Z`)));

export const displayName = (name: string) => name.replace(/,\s*[A-Z]{2}$/, '');

function entryFor(row: ScheduleRow): { week: string; closesAt: string; entry: Entry } | null {
  const deadlines = deadlinesForEdition(row);
  // ITF doubles has no advance entry: players sign in on site, so a post stays up until the week starts.
  if (/^itf/i.test(row.level.trim())) {
    const week = deadlines[0]?.tournamentStart;
    return week ? { week, closesAt: `${week}T23:59:00.000Z`, entry: 'onsite' } : null;
  }
  const doubles = deadlines.find((d) => d.kind === 'doubles');
  if (!doubles) return null;
  return { week: doubles.tournamentStart, closesAt: doubles.deadlineAtIso, entry: doubles.category === 'grandslam' ? 'approx' : 'deadline' };
}

/** Every week that still has somewhere to play doubles, soonest first. A closed event is not offered. */
export function openWeeks(rows: ScheduleRow[], now: Date): Week[] {
  const weeks = new Map<string, WeekEvent[]>();
  for (const row of rows) {
    if (!LEVELS.test(row.level.trim()) || /cancel/i.test(row.name)) continue;
    const found = entryFor(row);
    if (!found || Date.parse(found.closesAt) <= now.getTime()) continue;
    const events = weeks.get(found.week) ?? [];
    events.push({ id: row.edition_id, slug: row.slug, name: displayName(row.name), level: row.level, country: row.country, closesAt: found.closesAt, entry: found.entry });
    weeks.set(found.week, events);
  }
  return [...weeks.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, events]) => ({ week, events: events.sort((a, b) => a.name.localeCompare(b.name)) }));
}

/** ATP, Slam and Challenger weeks come before an ITF-only week when choosing what to show first. */
export const hasTourEvent = (week: Week) => week.events.some((e) => e.entry !== 'onsite');

export type Season = { year: number; cut: number; gotIn: boolean; /** A later alternate got in down to here; not counted. */ alts?: number };
export type Record_ = { made: number; of: number; seasons: Season[] };
export type Tag = { id: string; name: string; made: number | null; of: number | null; /** Newest first; behind `made` of `of`. */ seasons?: Season[]; /** ATP 500 doubles qualifying. */ qualifying?: Record_ };

/** "Got in N of the last M seasons on record" for a team, one tag per tournament, best first. Real cuts only. */
export function tagsFor(events: WeekEvent[], history: Map<string, DoublesHistory>, team: number | null, year: number): Tag[] {
  return events
    .map((e) => {
      const past = history.get(e.slug) ?? {};
      const read = (cut: 'doubles' | 'qualifying', alts: 'doublesAlts' | 'qualifyingAlts'): Record_ | undefined => {
        const found = track(past, (s) => (s as DoublesHistory[number])[cut], team, year);
        return found
          ? { made: found.made, of: found.of, seasons: found.seasons.map((y) => ({ year: y.year, cut: y.cut, gotIn: y.got_in, alts: past[y.year][alts] })) }
          : undefined;
      };
      const main = read('doubles', 'doublesAlts');
      const qualifying = /^atp 500/i.test(e.level.trim()) ? read('qualifying', 'qualifyingAlts') : undefined;
      return { id: e.id, name: e.name, made: main?.made ?? null, of: main?.of ?? null, seasons: main?.seasons, qualifying };
    })
    .sort((a, b) => share(b) - share(a) || a.name.localeCompare(b.name));
}

const share = (t: Tag) => (t.of ? (t.made as number) / t.of : -1);

// ---------- what a viewer sees ----------

export type ListedPlayer = { userId: string; name: string; rank: number | null; side: Side; eventIds: string[] };

export type PlayerCard = {
  /** Present only for a viewer who has claimed their own name. */
  id?: string;
  name?: string;
  rank: number | null;
  side: Side;
  tags: Tag[];
  status?: 'none' | 'asked' | 'askedYou';
  /** The two best rankings added: the number the entry list uses. */
  team?: number | null;
};

export type Viewer = { userId: string; rank: number | null } | null;

export const teamRank = (a: number | null, b: number | null): number | null => (a != null && b != null ? a + b : null);

/**
 * The list for one week. Someone who has not claimed a name gets rankings and cities only: no names, no ids.
 * Posts with nothing left open are dropped.
 */
export function playerCards(opts: {
  posts: ListedPlayer[];
  events: WeekEvent[];
  history: Map<string, DoublesHistory>;
  viewer: Viewer;
  askedByMe: Set<string>;
  askedMe: Set<string>;
  year: number;
}): PlayerCard[] {
  const { posts, events, history, viewer, askedByMe, askedMe, year } = opts;
  const cards = posts.flatMap((p): PlayerCard[] => {
    if (viewer && p.userId === viewer.userId) return [];
    const open = events.filter((e) => p.eventIds.includes(e.id));
    if (!open.length) return [];
    if (!viewer) {
      return [{ rank: p.rank, side: p.side, tags: open.map((e) => ({ id: e.id, name: e.name, made: null, of: null })) }];
    }
    const team = teamRank(viewer.rank, p.rank);
    return [{
      id: p.userId,
      name: p.name,
      rank: p.rank,
      side: p.side,
      tags: tagsFor(open, history, team, year),
      team,
      status: askedMe.has(p.userId) ? 'askedYou' : askedByMe.has(p.userId) ? 'asked' : 'none',
    }];
  });
  const rank = (c: PlayerCard) => c.rank ?? Number.MAX_SAFE_INTEGER;
  return cards.sort((a, b) => (viewer && a.tags[0] && b.tags[0] ? share(b.tags[0]) - share(a.tags[0]) : 0) || rank(a) - rank(b));
}
