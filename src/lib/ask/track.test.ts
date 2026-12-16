import { describe, expect, it } from 'vitest';
import { mainOrQualifying, track, verdictFromRecord } from './entry-filter';

const hist = {
  2022: { singles_main: 400, singles_qualifying: 700 },
  2023: { singles_main: 500, singles_qualifying: 800 },
  2024: { singles_main: 600 },
  2025: { singles_main: 300, singles_qualifying: 850 },
  2026: { singles_main: 472, singles_qualifying: 914 },
};

describe('track', () => {
  it('counts the seasons whose cut the ranking was at or below (lower number = better)', () => {
    const t = track(hist, (s) => s.singles_main, 480, 2027)!;
    expect(t.of).toBe(5);
    expect(t.made).toBe(2); // 2023 (500) and 2024 (600); 480 is not inside 400, 300 or 472
    expect(t.seasons[0]).toEqual({ year: 2026, cut: 472, got_in: false });
  });
  it('a ranking exactly on the cut gets in', () => {
    expect(track(hist, (s) => s.singles_main, 472, 2026, 1)!.made).toBe(1);
  });
  it('never looks past the event year and keeps only the most recent seasons', () => {
    const t = track(hist, (s) => s.singles_main, 100, 2024, 2)!;
    expect(t.seasons.map((s) => s.year)).toEqual([2024, 2023]);
  });
  it('skips seasons with no cut for that draw, and returns null with nothing to count', () => {
    expect(track(hist, (s) => s.singles_qualifying, 750, 2024)!.of).toBe(2); // 2024 has no qualifying cut
    expect(track(hist, (s) => s.doubles, 100, 2026)).toBeNull();
    expect(track(hist, (s) => s.singles_main, null, 2026)).toBeNull();
  });
  it('main-or-qualifying uses the looser cut each season', () => {
    expect(mainOrQualifying({ singles_main: 400, singles_qualifying: 700 })).toBe(700);
    expect(mainOrQualifying({ singles_main: 600 })).toBe(600);
    expect(mainOrQualifying({})).toBeUndefined();
  });
});

describe('verdictFromRecord', () => {
  const t = (made: number, of: number) => ({ made, of, seasons: [] });
  it('maps a record to a word', () => {
    expect(verdictFromRecord(t(4, 5), t(5, 5))).toBe('likely main draw');
    expect(verdictFromRecord(t(1, 5), t(4, 5))).toBe('likely at least qualifying');
    expect(verdictFromRecord(t(2, 5), t(2, 5))).toBe('borderline');
    expect(verdictFromRecord(t(0, 5), t(1, 5))).toBe('unlikely');
    expect(verdictFromRecord(null, null)).toBeNull();
  });
  it('one season is not enough to call it likely', () => {
    expect(verdictFromRecord(t(1, 1), t(1, 1))).toBe('borderline');
  });
});
