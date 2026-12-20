// The rules of the doubles partner finder, with no database: which weeks are open, when a post expires, what each
// team would have got into, and what each viewer is allowed to see.

import { track } from './ask/entry-filter';
import { deadlinesForEdition, mondayOfWeekUtc } from './entry-deadlines';
import type { ScheduleRow } from './types';

export type Side = 'deuce' | 'ad' | 'either';
export const isSide = (v: unknown): v is Side => v === 'deuce' || v === 'ad' || v === 'either';

/** How many weeks the screen offers. */
export const MAX_WEEKS = 6;

export type WeekEvent = { id: string; slug: string; name: string; level: string; country: string | null; closesAt: string };
export type Week = { week: string; events: WeekEvent[] };

/** Cuts by season for one tournament: the combined number that got a doubles team in. */
export type DoublesHistory = Record<number, { doubles?: number }>;

// Tour events that take doubles entries. Grand Slams, ITF, Finals and team events are left out.
const LEVELS = /^(atp (250|500|1000)|challenger)/i;

const ymd = (d: Date) => d.toISOString().slice(0, 10);

export const weekOf = (start: string): string => ymd(mondayOfWeekUtc(new Date(`${start}T00:00:00Z`)));

export const displayName = (name: string) => name.replace(/,\s*[A-Z]{2}$/, '');

/** Weeks that still have somewhere to enter doubles, soonest first. A closed event is not offered. */
export function openWeeks(rows: ScheduleRow[], now: Date, max = MAX_WEEKS): Week[] {
  const weeks = new Map<string, WeekEvent[]>();
  for (const row of rows) {
    if (!LEVELS.test(row.level.trim())) continue;
    const deadline = deadlinesForEdition(row).find((d) => d.kind === 'doubles');
    if (!deadline || Date.parse(deadline.deadlineAtIso) <= now.getTime()) continue;
    const events = weeks.get(deadline.tournamentStart) ?? [];
    events.push({ id: row.edition_id, slug: row.slug, name: displayName(row.name), level: row.level, country: row.country, closesAt: deadline.deadlineAtIso });
    weeks.set(deadline.tournamentStart, events);
  }
  return [...weeks.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(0, max)
    .map(([week, events]) => ({ week, events: events.sort((a, b) => a.name.localeCompare(b.name)) }));
}

export type Tag = { id: string; name: string; made: number | null; of: number | null };

/** "Got in N of the last M seasons on record" for a team, one tag per tournament, best first. Real cuts only. */
export function tagsFor(events: WeekEvent[], history: Map<string, DoublesHistory>, team: number | null, year: number): Tag[] {
  return events
    .map((e) => {
      const record = track(history.get(e.slug) ?? {}, (s) => s.doubles, team, year);
      return { id: e.id, name: e.name, made: record?.made ?? null, of: record?.of ?? null };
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
};

export type Viewer = { userId: string; rank: number | null } | null;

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
    const team = viewer.rank != null && p.rank != null ? viewer.rank + p.rank : null;
    return [{
      id: p.userId,
      name: p.name,
      rank: p.rank,
      side: p.side,
      tags: tagsFor(open, history, team, year),
      status: askedMe.has(p.userId) ? 'askedYou' : askedByMe.has(p.userId) ? 'asked' : 'none',
    }];
  });
  const rank = (c: PlayerCard) => c.rank ?? Number.MAX_SAFE_INTEGER;
  return cards.sort((a, b) => (viewer && a.tags[0] && b.tags[0] ? share(b.tags[0]) - share(a.tags[0]) : 0) || rank(a) - rank(b));
}
