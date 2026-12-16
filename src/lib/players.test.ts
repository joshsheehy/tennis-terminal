import { describe, expect, it } from 'vitest';
import type { RankedPlayer } from './after-alts';
import {
  bestRank,
  buildPlayerIndex,
  combinedRank,
  expandEvent,
  matchIds,
  nameKey,
  parseBreakdownJson,
  projectDrops,
  searchPlayers,
  type BreakdownEvent,
} from './players';

describe('nameKey', () => {
  it('ignores accents, punctuation and order', () => {
    expect(nameKey('Davidovich Fokina, Alejandro')).toBe(nameKey('alejandro-davidovich-fokina'));
    expect(nameKey('Dávila-Pérez')).toBe('davila perez');
  });
});

describe('matchIds', () => {
  const players: RankedPlayer[] = [
    [2303, 'Betancourt Gonzalez', 'Pablo', 'MEX'],
    [2303, 'Smith', 'Adam', 'USA'], // tie at 2303
    [16, 'Davidovich Fokina', 'Alejandro', 'ESP'],
    [721, 'Sheehy', 'Joshua', 'USA'],
    [999, 'Nobody', 'Known', ''],
  ];
  const directory = [
    { id: 'B1', slug: 'pablo-betancourt-gonzalez', rank: 2303 },
    { id: 'S1', slug: 'adam-smith', rank: 2303 },
    { id: 'D1', slug: 'alejandro-davidovich-fokina', rank: 16 },
    { id: 'S0NN', slug: 'joshua-sheehy', rank: 721 },
  ];
  it('pairs by rank and name, never by position inside a tie', () => {
    expect(matchIds(players, [...directory].reverse())).toEqual(['B1', 'S1', 'D1', 'S0NN', null]);
  });
  it('accepts a slug that differs by a middle name when only one candidate is left at that rank', () => {
    expect(matchIds([[50, 'Carreno Busta', 'Pablo', 'ESP']], [{ id: 'C1', slug: 'pablo-carreno-busta', rank: 50 }])).toEqual(['C1']);
    expect(matchIds([[50, 'Zzz', 'Pablo', 'ESP']], [{ id: 'C1', slug: 'pablo-carreno-busta', rank: 50 }])).toEqual(['C1']);
    expect(matchIds([[51, 'Zzz', 'Pablo', 'ESP']], [{ id: 'C1', slug: 'pablo-carreno-busta', rank: 50 }])).toEqual([null]);
  });
});

describe('index, search and pairs', () => {
  const singles = {
    players: [[1, 'Zverev', 'Alexander', 'GER'], [721, 'Sheehy', 'Joshua', 'USA'], [5, 'Medvedev', 'Daniil', '']] as RankedPlayer[],
    stats: [[10350, 6100, 2460, 1790, 20, 0, 0], [45, 0, 0, 45, 11, 0, 0], [4220, 510, 1680, 2030, 25, 0, 0]],
    ids: ['Z355', 'S0NN', null] as Array<string | null>,
  };
  const doubles = {
    players: [[197, 'Sheehy', 'Joshua', 'USA'], [3, 'Heliovaara', 'Harri', 'FIN']] as RankedPlayer[],
    stats: [[395, 29, 0, 0], [8530, 30, 0, 0]],
    ids: ['S0NN', null] as Array<string | null>,
  };
  const index = buildPlayerIndex(singles, doubles);
  it('merges one person across both lists', () => {
    const j = index.find((p) => p.atpId === 'S0NN')!;
    expect(j.singles).toMatchObject({ rank: 721, points: 45, played: 11 });
    expect(j.doubles).toMatchObject({ rank: 197, points: 395, played: 29 });
    expect(index).toHaveLength(4);
  });
  it('finds by partial words in any order, best ranked first', () => {
    expect(searchPlayers(index, 'shee jo').map((p) => p.name)).toEqual(['Joshua Sheehy']);
    expect(searchPlayers(index, 'z')).toEqual([]);
    expect(searchPlayers(index, 'medv')[0].singles?.points).toBe(4220);
  });
  it('adds each player\'s best ranking, singles or doubles', () => {
    const j = index.find((p) => p.atpId === 'S0NN')!;
    const h = index.find((p) => p.name.includes('Heliovaara'))!;
    expect(bestRank(j)).toEqual({ rank: 197, from: 'doubles' });
    expect(combinedRank(j, h)).toMatchObject({ total: 200 });
    const z = index.find((p) => p.atpId === 'Z355')!;
    expect(combinedRank(z, j)!.total).toBe(1 + 197);
  });
});

describe('breakdown json', () => {
  const json = {
    PlayerId: 'S0NN',
    Rank: 197,
    Points: 395,
    Breakdown: [
      {
        EventClass: 'Best of Other Countable Tournaments',
        EventType: 'CH',
        Events: [
          { EventId: '6857', EventName: 'Mouilleron le Captif CH', EventDate: '2026-09-28T00:00:00', HiRound: { ShortName: 'W' }, Points: 75, PointsDropDate: '2027-10-04T00:00:00' },
        ],
      },
      {
        EventClass: 'Non-Countable Tournaments',
        EventType: 'CH',
        Events: [{ EventId: '1', EventName: 'Villena CH', EventDate: '2026-10-05T00:00:00', HiRound: { ShortName: 'R16' }, PointsDropDate: '2027-10-18T00:00:00' }],
      },
    ],
  };
  it('compacts events and marks the non-counting ones', () => {
    const p = parseBreakdownJson(json)!;
    expect(p.rank).toBe(197);
    expect(p.events[0]).toEqual(['6857', 'Mouilleron le Captif CH', '2026-09-28', 'W', 75, '2027-10-04', 1, 'CH']);
    expect(p.events[1]).toEqual(['1', 'Villena CH', '2026-10-05', 'R16', 0, '2027-10-18', 0, 'CH']);
    expect(expandEvent(p.events[0]).counts).toBe(true);
  });
  it('rejects anything that is not a breakdown', () => {
    expect(parseBreakdownJson({ nope: 1 })).toBeNull();
    expect(parseBreakdownJson(null)).toBeNull();
  });
});

describe('projectDrops', () => {
  const ev = (id: string, points: number, dropDate: string, counts: boolean, type = 'CH'): BreakdownEvent => ({ id, name: id, date: '2026-01-01', round: 'QF', points, dropDate, counts, type });
  it('shows what leaves each Monday and what the best idle result would replace', () => {
    const rows = projectDrops(
      [ev('a', 50, '2027-01-18', true), ev('b', 20, '2027-02-01', true), ev('x', 16, '2027-06-01', false), ev('y', 3, '2027-06-01', false), ev('gone', 99, '2026-11-01', true)],
      '2026-12-15'
    );
    expect(rows.map((r) => [r.dropDate, r.leavingPoints, r.replacedBy, r.net])).toEqual([
      ['2027-01-18', 50, 16, -34],
      ['2027-02-01', 20, 3, -17],
    ]);
  });
  it('does not refill a dropped Slam or Masters from the pile', () => {
    const rows = projectDrops([ev('gs', 500, '2027-01-18', true, 'GS'), ev('x', 100, '2027-06-01', false, '500')], '2026-12-15');
    expect(rows[0]).toMatchObject({ leavingPoints: 500, replacedBy: 0, net: -500 });
  });
});
