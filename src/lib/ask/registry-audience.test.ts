import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.stubEnv('DATABASE_URL', 'postgres://user:pass@localhost:5432/none');

// The saved-profile tools and the profile loader are replaced so the test can see exactly what a request touches.
const calls = { prime: 0, myProfile: 0, entry: [] as unknown[] };
vi.mock('./live-profile', () => ({
  primeProfile: vi.fn(async () => {
    calls.prime++;
  }),
}));
vi.mock('./planner', () => ({
  myProfile: vi.fn(async () => {
    calls.myProfile++;
    return { player: 'OWNER', singles: { rank: 721 } };
  }),
  entryCheck: vi.fn(async (a: { singles_rank?: number }) => {
    calls.entry.push(a);
    await new Promise((r) => setTimeout(r, a.singles_rank ? 5 : 1));
    return { your_rank: a.singles_rank ?? 721 }; // 721 = the owner's saved ranking
  }),
}));

let reg: typeof import('./registry');
beforeEach(async () => {
  reg = await import('./registry');
  calls.prime = 0;
  calls.myProfile = 0;
  calls.entry = [];
});

describe('what a public (non-owner) account can use', () => {
  it('is not offered the saved-profile tool, and entry_check says rankings must be typed', () => {
    const defs = reg.toolDefinitions('public');
    expect(defs.map((d) => d.name)).toEqual(['search_tournaments', 'tournament_cuts', 'cuts_by_level', 'player_profile', 'entry_check']);
    expect(defs.find((d) => d.name === 'entry_check')!.description).toMatch(/MUST pass/);
    expect(JSON.stringify(defs)).not.toMatch(/saved profile/i);
  });

  it('the owner still gets all five tools with the saved-profile wording', () => {
    const defs = reg.toolDefinitions();
    expect(defs.map((d) => d.name)).toContain('my_profile');
    expect(defs.find((d) => d.name === 'entry_check')!.description).toMatch(/saved profile/);
  });

  it('refuses my_profile even if the model asks for it, without loading anything', async () => {
    const r = await reg.runTool('my_profile', {}, 'public');
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/not available/);
    expect(calls.myProfile + calls.prime).toBe(0);
  });

  it('refuses entry_check with no rankings, so it can never fall back to the saved profile', async () => {
    for (const input of [{}, { from: '2027-01-04' }, { player: 'josh' }]) {
      const r = await reg.runTool('entry_check', input, 'public');
      expect(r.ok).toBe(false);
      expect(r.text).toMatch(/ask the player/i);
    }
    expect(calls.entry).toEqual([]);
    expect(calls.prime).toBe(0);
  });

  it('runs entry_check on typed rankings without ever loading the saved profile', async () => {
    const r = await reg.runTool('entry_check', { doubles_rank: 300 }, 'public');
    expect(r.ok).toBe(true);
    expect(calls.entry).toHaveLength(1);
    expect(calls.prime).toBe(0);
  });

  it('keeps an owner request and a public request apart when they run at the same time', async () => {
    const [owner, pub] = await Promise.all([
      reg.runTool('entry_check', {}, 'owner'),
      reg.runTool('entry_check', { singles_rank: 500 }, 'public'),
    ]);
    expect(JSON.parse(owner.text)).toEqual({ your_rank: 721 });
    expect(JSON.parse(pub.text)).toEqual({ your_rank: 500 });
    expect(calls.prime).toBe(1); // only the owner's request loaded the profile
  });
});
