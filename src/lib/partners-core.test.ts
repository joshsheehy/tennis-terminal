import { describe, expect, it } from 'vitest';
import { openWeeks, playerCards, tagsFor, type DoublesHistory, type ListedPlayer, type WeekEvent } from './partners-core';
import type { ScheduleRow } from './types';

const row = (id: string, level: string, start: string): ScheduleRow =>
  ({ edition_id: id, slug: id, name: `${id}, AU`, city: id, country: 'X', level, start_date: start, year: Number(start.slice(0, 4)) }) as ScheduleRow;

const now = new Date('2026-12-20T12:00:00Z');

describe('openWeeks', () => {
  it('offers tour and Challenger weeks whose doubles entry is still open', () => {
    const weeks = openWeeks(
      [
        row('bengaluru', 'Challenger 125', '2027-01-04'),
        row('brisbane', 'ATP 250', '2027-01-04'), // ATP doubles closes 14 days before: Dec 21
        row('monastir', 'ITF M25', '2027-01-04'),
        row('ao', 'Grand Slam', '2027-01-18'),
        row('old', 'Challenger 50', '2026-12-21'), // closed Dec 14
      ],
      now
    );
    expect(weeks.map((w) => w.week)).toEqual(['2027-01-04']);
    expect(weeks[0].events.map((e) => e.name)).toEqual(['bengaluru', 'brisbane']);
    expect(weeks[0].events[0].closesAt).toBe('2026-12-28T17:00:00.000Z');
  });

  it('drops an event once its deadline passes', () => {
    const rows = [row('bengaluru', 'Challenger 125', '2027-01-04')];
    expect(openWeeks(rows, new Date('2026-12-28T16:59:00Z'))).toHaveLength(1);
    expect(openWeeks(rows, new Date('2026-12-28T17:01:00Z'))).toHaveLength(0);
  });
});

const events: WeekEvent[] = [
  { id: 'e1', slug: 'bengaluru', name: 'Bengaluru', level: 'Challenger 125', country: 'IN', closesAt: '2026-12-28T17:00:00Z' },
  { id: 'e2', slug: 'noumea', name: 'Nouméa', level: 'Challenger 75', country: 'NC', closesAt: '2026-12-28T17:00:00Z' },
];
const history = new Map<string, DoublesHistory>([
  ['bengaluru', { 2026: { doubles: 497 }, 2025: { doubles: 550 }, 2024: { doubles: 374 }, 2023: { doubles: 402 }, 2022: { doubles: 600 } }],
]);
const posts: ListedPlayer[] = [
  { userId: 'far', name: 'Far Player', rank: 340, side: 'ad', eventIds: ['e1'] },
  { userId: 'near', name: 'Near Player', rank: 121, side: 'either', eventIds: ['e1', 'e2'] },
  { userId: 'me', name: 'Me Myself', rank: 197, side: 'either', eventIds: ['e1'] },
  { userId: 'gone', name: 'Gone Player', rank: 50, side: 'either', eventIds: ['closed'] },
];

describe('tagsFor', () => {
  it('counts real seasons the team would have got in', () => {
    expect(tagsFor(events, history, 197 + 188, 2027)).toEqual([
      { id: 'e1', name: 'Bengaluru', made: 4, of: 5 },
      { id: 'e2', name: 'Nouméa', made: null, of: null },
    ]);
  });
});

describe('playerCards', () => {
  const base = { posts, events, history, askedByMe: new Set(['far']), askedMe: new Set<string>(), year: 2027 };

  it('gives a player who has not claimed a name no names and no ids', () => {
    const cards = playerCards({ ...base, viewer: null });
    expect(cards).toHaveLength(3);
    expect(JSON.stringify(cards)).not.toMatch(/Player|Myself|"id":"(far|near|me)"|userId|status/);
    expect(cards.map((c) => c.rank)).toEqual([121, 197, 340]);
  });

  it('lists the others, best fit first, and never the viewer or a closed post', () => {
    const cards = playerCards({ ...base, viewer: { userId: 'me', rank: 197 } });
    expect(cards.map((c) => [c.name, c.status])).toEqual([['Near Player', 'none'], ['Far Player', 'asked']]);
    expect(cards[0].tags[0]).toMatchObject({ name: 'Bengaluru', made: 5, of: 5 });
  });
});
