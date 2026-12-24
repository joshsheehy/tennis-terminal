import { describe, expect, it } from 'vitest';
import { openWeeks, playerCards, tagsFor, type DoublesHistory, type ListedPlayer, type WeekEvent } from './partners-core';
import type { ScheduleRow } from './types';

const row = (id: string, level: string, start: string): ScheduleRow =>
  ({ edition_id: id, slug: id, name: `${id}, AU`, city: id, country: 'X', level, start_date: start, year: Number(start.slice(0, 4)) }) as ScheduleRow;

const now = new Date('2026-12-20T12:00:00Z');

describe('openWeeks', () => {
  it('offers every event two players can enter, as far ahead as the calendar goes', () => {
    const weeks = openWeeks(
      [
        row('bengaluru', 'Challenger 125', '2027-01-04'),
        row('brisbane', 'ATP 250', '2027-01-04'), // ATP doubles closes 14 days before: Dec 21
        row('monastir', 'ITF M25', '2027-01-04'),
        row('ao', 'Grand Slam', '2027-01-18'),
        row('aoq', 'Grand Slam Qualifying', '2027-01-11'),
        row('finals', 'ATP Finals', '2027-11-15'),
        row('old', 'Challenger 50', '2026-12-21'), // closed Dec 14
        row('rome', 'ATP 1000', '2027-05-10'),
        row('a', 'Challenger 50', '2027-02-01'),
        row('b', 'Challenger 50', '2027-02-08'),
        row('c', 'Challenger 50', '2027-03-01'),
        row('d', 'Challenger 50', '2027-04-05'),
        row('e', 'Challenger 50', '2027-10-04'),
      ],
      now
    );
    expect(weeks.map((w) => w.week)).toEqual([
      '2027-01-04', '2027-01-18', '2027-02-01', '2027-02-08', '2027-03-01', '2027-04-05', '2027-05-10', '2027-10-04',
    ]);
    expect(weeks[0].events.map((e) => [e.name, e.entry])).toEqual([['bengaluru', 'deadline'], ['brisbane', 'deadline'], ['monastir', 'onsite']]);
    expect(weeks[1].events.map((e) => [e.name, e.entry])).toEqual([['ao', 'approx']]);
    expect(weeks[0].events[0].closesAt).toBe('2026-12-28T17:00:00.000Z');
  });

  it('drops an event once its deadline passes, and an ITF one once its week starts', () => {
    const rows = [row('bengaluru', 'Challenger 125', '2027-01-04'), row('monastir', 'ITF M25', '2027-01-04')];
    const names = (at: string) => openWeeks(rows, new Date(at)).flatMap((w) => w.events.map((e) => e.name));
    expect(names('2026-12-28T16:59:00Z')).toEqual(['bengaluru', 'monastir']);
    expect(names('2026-12-28T17:01:00Z')).toEqual(['monastir']);
    expect(names('2027-01-05T00:00:00Z')).toEqual([]);
  });

  it('leaves out a cancelled event', () => {
    expect(openWeeks([row('M15 Brisbane (Cancelled)', 'ITF M15', '2027-01-04')], now)).toEqual([]);
  });
});

const events: WeekEvent[] = [
  { id: 'e1', slug: 'bengaluru', name: 'Bengaluru', level: 'Challenger 125', country: 'IN', closesAt: '2026-12-28T17:00:00Z', entry: 'deadline' },
  { id: 'e2', slug: 'noumea', name: 'Nouméa', level: 'Challenger 75', country: 'NC', closesAt: '2026-12-28T17:00:00Z', entry: 'deadline' },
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
    const [bengaluru, noumea] = tagsFor(events, history, 197 + 188, 2027);
    expect(bengaluru).toMatchObject({ id: 'e1', name: 'Bengaluru', made: 4, of: 5 });
    expect(noumea).toMatchObject({ id: 'e2', name: 'Nouméa', made: null, of: null });
    // The popup lists the same seasons the count is made from, newest first.
    expect(bengaluru.seasons).toHaveLength(5);
    expect(bengaluru.seasons!.filter((y) => y.gotIn)).toHaveLength(4);
    expect(bengaluru.seasons!.every((y) => y.gotIn === 197 + 188 <= y.cut)).toBe(true);
    expect([...bengaluru.seasons!].sort((a, b) => b.year - a.year)).toEqual(bengaluru.seasons);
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

  it('shows the combined ranking', () => {
    const cards = playerCards({ ...base, viewer: { userId: 'me', rank: 197 } });
    expect(cards.map((c) => [c.name, c.team])).toEqual([['Near Player', 318], ['Far Player', 537]]);
  });

  it('lists the others, best fit first, and never the viewer or a closed post', () => {
    const cards = playerCards({ ...base, viewer: { userId: 'me', rank: 197 } });
    expect(cards.map((c) => [c.name, c.status])).toEqual([['Near Player', 'none'], ['Far Player', 'asked']]);
    expect(cards[0].tags[0]).toMatchObject({ name: 'Bengaluru', made: 5, of: 5 });
  });
});

describe('ATP 500 doubles qualifying', () => {
  const acapulco: WeekEvent = { id: 'a', slug: 'acapulco', name: 'Acapulco', level: 'ATP 500', country: 'Mexico', closesAt: '2027-02-08T17:00:00.000Z', entry: 'deadline' };
  const past = new Map([['acapulco', { 2026: { doubles: 98, qualifying: 513 }, 2025: { doubles: 110, qualifying: 115, qualifyingAlts: 2087 } }]]);

  it('keeps both draws, and never counts a late alternate as the cut', () => {
    const [tag] = tagsFor([acapulco], past, 435, 2027);
    expect([tag.made, tag.of]).toEqual([0, 2]);
    expect([tag.qualifying!.made, tag.qualifying!.of]).toEqual([1, 2]);
    expect(tag.qualifying!.seasons[1]).toEqual({ year: 2025, cut: 115, gotIn: false, alts: 2087 });
  });

  it('shows no qualifying for other levels', () => {
    expect(tagsFor([{ ...acapulco, level: 'ATP 250' }], past, 435, 2027)[0].qualifying).toBeUndefined();
  });
});
