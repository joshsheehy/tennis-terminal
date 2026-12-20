import { describe, expect, it, vi } from 'vitest';

vi.stubEnv('DATABASE_URL', 'postgres://user:pass@localhost:5432/none');

const { namesTournament, partnerNeeded, summarize } = await import('./planner');
const { forModel } = await import('./compact');
const { matchesShow, track, doublesMainOrQualifying } = await import('./entry-filter');

const dallasOpen = { name: 'Dallas Open', city: 'Dallas', slug: 'dallas-open-dallas' };

describe('asking about one tournament', () => {
  it('matches by name or city, in any case and without accents', () => {
    expect(namesTournament('dallas open', dallasOpen)).toBe(true);
    expect(namesTournament('Dallas', dallasOpen)).toBe(true);
    expect(namesTournament('bogota', { name: 'Bogotá', city: 'Bogotá', slug: 'bogota' })).toBe(true);
  });

  it('does not match another event that only shares part of the name', () => {
    expect(namesTournament('Dallas Open', { name: 'Dallas', city: 'Dallas', slug: 'dallas-challenger' })).toBe(false);
    expect(namesTournament('Rio Open', dallasOpen)).toBe(false);
    expect(namesTournament('  ', dallasOpen)).toBe(false);
  });
});

describe('the partner ranking it would have taken', () => {
  // Dallas Open's real doubles cuts
  const history = { 2025: { doubles: 126, doubles_qualifying: 280 }, 2026: { doubles: 107, doubles_qualifying: 210 }, 2024: {} };

  it('covers the main draw and the qualifying draw, latest season first', () => {
    const r = partnerNeeded(history, 197)!;
    expect(r.latest).toEqual({ year: 2026, main: { cut: 107, partner_must_be_ranked: null }, qualifying: { cut: 210, partner_must_be_ranked: 13 } });
    expect(r.by_season[1].qualifying).toEqual({ cut: 280, partner_must_be_ranked: 83 });
  });

  it('leaves qualifying empty where there is no such draw', () => {
    expect(partnerNeeded({ 2026: { doubles: 500 } }, 100)!.latest).toEqual({ year: 2026, main: { cut: 500, partner_must_be_ranked: 400 }, qualifying: null });
  });

  it('is absent with no ranking or no doubles cut on record', () => {
    expect(partnerNeeded(history, null)).toBeNull();
    expect(partnerNeeded({ 2026: {} }, 197)).toBeNull();
  });
});

describe('doubles qualifying reaches the AI', () => {
  const rec = (cut: number, got_in: boolean) => ({ made: got_in ? 1 : 0, of: 1, seasons: [{ year: 2026, cut, got_in }] });

  it('keeps the qualifying record and the partner numbers in the short copy the AI reads', () => {
    const full = { events: [{ name: 'Dallas Open', level: 'ATP 500', calendar: 'published', singles: null, page_url: 'u', doubles: { entry_record: rec(107, false), main_or_qualifying_record: rec(210, false), against_latest_cut: 'would not have got in (2026)', team_ranking: 397, partner_needed: partnerNeeded({ 2026: { doubles: 107, doubles_qualifying: 210 } }, 197) } }] };
    const short = forModel('entry_check', JSON.stringify(full), 10_000);
    expect(short).toContain('doubles_main_or_qualifying');
    expect(short).toContain('2026 main cut 107: no partner possible; qualifying cut 210: partner 13 or better');
  });

  it('counts a qualifying-only season as getting in for the doubles filter', () => {
    const row = { singles: null, doubles: { verdict: 'borderline', against_latest_cut: 'would have made doubles qualifying (2026)' } };
    expect(matchesShow(row, 'doubles_in')).toBe(true);
  });
});

describe('totals counted for the AI', () => {
  const dbl = (text: string, main: number | null) => ({ against_latest_cut: text, partner_needed: { latest: { year: 2026, main: { cut: 0, partner_must_be_ranked: main }, qualifying: null }, by_season: [] } });
  const rows = [
    { singles: { against_latest_cut: 'would have made main draw (2026)' }, doubles: dbl('would have got in (2026)', 300) },
    { singles: { against_latest_cut: 'would have made qualifying (2026)' }, doubles: dbl('would not have got in (2026)', 120) },
    { singles: { against_latest_cut: 'would not have got in (2026)' }, doubles: dbl('would not have got in (2026)', null) },
    { singles: { against_latest_cut: 'no data' }, doubles: null },
  ];

  it('counts singles, doubles and what each partner ranking opens up', () => {
    const t = summarize(rows);
    expect(t.singles).toEqual({ events_with_a_cut: 3, made_main_draw: 1, made_at_least_qualifying: 2 });
    expect(t.doubles).toEqual({ events_with_a_cut: 3, got_in_with_the_partner_used: 1 });
    expect(t.by_partner_ranking!.gets_into.filter((g) => [100, 200, 500].includes(g.partner_ranked))).toEqual([
      { partner_ranked: 100, events: 2 },
      { partner_ranked: 200, events: 1 },
      { partner_ranked: 500, events: 0 },
    ]);
  });
});

describe('doubles qualifying record', () => {
  it('counts only seasons that have a qualifying cut on record', () => {
    const history = { 2024: { doubles: 197 }, 2025: { doubles: 126, doubles_qualifying: 280 }, 2026: { doubles: 107, doubles_qualifying: 210 } };
    const t = track(history, doublesMainOrQualifying, 250, 2026)!;
    expect([t.made, t.of]).toEqual([1, 2]);
  });
});

describe('closing dates handed to the AI', () => {
  const row = (name: string, date: string, draw: string) => ({ name, singles: null, doubles: null, next_deadline: { draw, date, days_left: 1 } });

  it('gives the next two dates, each with only its own events', () => {
    const t = summarize([row('C', '2027-01-04', 'Singles'), row('A', '2026-12-21', 'Singles'), row('B', '2026-12-28', 'Doubles'), row('A2', '2026-12-21', 'Singles')]);
    expect(t.closing_next!.map((g) => [g.date, g.draw, g.events])).toEqual([
      ['2026-12-21', 'Singles', ['A', 'A2']],
      ['2026-12-28', 'Doubles', ['B']],
    ]);
  });
});
