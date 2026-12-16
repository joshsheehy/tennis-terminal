import { describe, expect, it, vi } from 'vitest';

vi.mock('../db', () => ({ pool: { query: vi.fn() } }));

import { buildProfile } from './live-profile';

const rows = [
  {
    kind: 'singles',
    list_date: '2026-12-14',
    rank: 700,
    points: 30,
    events: [
      ['1', 'Cleveland CH', '2026-02-02', 'SF', 26, '2027-02-08', 1, 'CH'],
      ['2', 'Somewhere M15', '2026-03-02', 'R16', 1, '2027-03-08', 0, 'ITF'],
    ],
  },
] as Parameters<typeof buildProfile>[0];

describe('buildProfile', () => {
  it('splits counting and non-counting results and keeps the drop date', () => {
    const p = buildProfile(rows, 'sam-player', 200);
    expect(p.player).toBe('Sam Player');
    expect(p.fetched).toBe('2026-12-14');
    expect(p.singles.countable).toEqual([{ date: '2026-02-02', event: 'Cleveland CH', round: 'SF', points: 26, drop_date: '2027-02-08' }]);
    expect(p.singles.non_countable).toHaveLength(1);
    expect(p.partner_doubles_rank).toBe(200);
  });

  it('gives an empty doubles book when only singles is stored', () => {
    const p = buildProfile(rows, null, null);
    expect(p.doubles).toMatchObject({ points: 0, countable: [] });
    expect(p.partner_doubles_rank).toBeUndefined();
  });

  it('says so when nothing is stored', () => {
    expect(() => buildProfile([], null, null)).toThrow(/weekly rank pull/);
  });
});
