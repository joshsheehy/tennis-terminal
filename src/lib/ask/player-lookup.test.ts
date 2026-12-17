/* eslint-disable @typescript-eslint/no-explicit-any -- test reads loose result objects */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../db', () => ({ pool: { query: vi.fn() } }));

const index = [
  { key: 'S1', atpId: 'S1', name: 'Sam Smith', country: 'USA', singles: { rank: 300, points: 150 }, doubles: { rank: 250, points: 190 } },
  { key: 'S2', atpId: 'S2', name: 'Sam Smithers', country: 'GBR', singles: { rank: 700, points: 40 }, doubles: null },
  { key: 'R1', atpId: 'R1', name: 'Alex Rarename', country: 'ESP', singles: { rank: 500, points: 70 }, doubles: null },
  { key: 'N1', atpId: null, name: 'Nia NoId', country: 'FRA', singles: { rank: 900, points: 10 }, doubles: null },
];
const getBreakdowns = vi.fn(async (id: string) =>
  id === 'R1'
    ? [{ kind: 'singles', listDate: '2026-12-14', rank: 500, points: 70, fetchedAt: '', events: [['1', 'Cleveland CH', '2026-02-02', 'SF', 70, '2027-02-08', 1, 'CH']] }]
    : []
);
vi.mock('../player-store', () => ({ getPlayerIndex: vi.fn(async () => ({ index, listDate: '2026-12-14' })), getBreakdowns: (id: string) => getBreakdowns(id) }));

import { setLiveProfile } from './model';
import { playerProfile } from './player-lookup';

beforeEach(() => {
  getBreakdowns.mockClear();
  // The owner's saved profile is loaded in the same process; a lookup must never show it.
  setLiveProfile({ player: 'OWNER NAME', fetched: '2026-12-14', singles: { rank: 721, points: 45, countable: [], non_countable: [] }, doubles: { rank: 197, points: 395, countable: [], non_countable: [] } });
});

describe('playerProfile (look a player up by name)', () => {
  it('returns that player\'s points, not the saved profile', async () => {
    const r = (await playerProfile({ name: 'rarename' }, '2026-12-17')) as Record<string, any>;
    expect(r.found).toBe(true);
    expect(r.subject).toBe('Alex Rarename (ESP)');
    expect(r.player).toBe('Alex Rarename');
    expect(r.singles.rank).toBe(500);
    expect(r.singles.points).toBe(70);
    expect(r.singles.points_book[0].result).toBe('Cleveland CH SF');
    expect(JSON.stringify(r)).not.toMatch(/OWNER NAME|721|395/);
  });

  it('asks which player when several match, with enough to tell them apart, and shows no points', async () => {
    const r = (await playerProfile({ name: 'sam smi' })) as Record<string, any>;
    expect(r.found).toBe(false);
    expect(r.several).toBe(true);
    expect(r.candidates.map((c: { name: string }) => c.name)).toEqual(['Sam Smith', 'Sam Smithers']);
    expect(r.candidates[0]).toMatchObject({ country: 'USA', singles_rank: 300, doubles_rank: 250, atp_id: 'S1' });
    expect(getBreakdowns).not.toHaveBeenCalled();
  });

  it('takes an exact full name over a longer one that also matches', async () => {
    const r = (await playerProfile({ name: 'Sam Smith' })) as Record<string, any>;
    expect(r.several).toBeUndefined(); // it picked Sam Smith (S1), not Sam Smithers
    expect(getBreakdowns).toHaveBeenCalledWith('S1');
    expect(r.message).toMatch(/Sam Smith yet/);
  });

  it('says plainly when nobody matches, and when a player has no stored breakdown', async () => {
    expect(await playerProfile({ name: 'Zzzz Qqqq' })).toMatchObject({ found: false });
    const none = (await playerProfile({ name: 'Nia NoId' })) as Record<string, any>;
    expect(none.found).toBe(false);
    expect(none.message).toMatch(/no ATP id/);
  });

  it('can pick one of several by ATP id', async () => {
    const r = (await playerProfile({ name: 'sam smi', atp_id: 's2' })) as Record<string, any>;
    expect(r.found).toBe(false);
    expect(r.message).toMatch(/no points breakdown stored for Sam Smithers/);
    expect(getBreakdowns).toHaveBeenCalledWith('S2');
  });
});
