import { describe, expect, it } from 'vitest';
import { matchesShow, nextDeadline, type FilterableRow } from './entry-filter';

const row = (singles: string | null, singlesCut: string, doubles: string | null = null, doublesCut = 'no data'): FilterableRow => ({
  singles: singles ? { verdict: singles, against_latest_cut: singlesCut } : null,
  doubles: doubles ? { verdict: doubles, against_latest_cut: doublesCut } : null,
});

describe('matchesShow', () => {
  it('keeps everything for "all"', () => {
    expect(matchesShow(row('unlikely', 'would not have got in (2026)'), 'all')).toBe(true);
  });

  it('main draw: a real cut the ranking made counts, even when the chance is modest', () => {
    expect(matchesShow(row('borderline', 'would have made main draw (2026)'), 'singles_main_draw')).toBe(true);
  });

  it('main draw: a likely main draw counts when there is no cut to compare with yet', () => {
    expect(matchesShow(row('likely main draw', 'no data'), 'singles_main_draw')).toBe(true);
  });

  it('main draw: qualifying-only and missed events are left out', () => {
    expect(matchesShow(row('likely at least qualifying', 'would have made qualifying (2026)'), 'singles_main_draw')).toBe(false);
    expect(matchesShow(row('unlikely', 'would not have got in (2026)'), 'singles_main_draw')).toBe(false);
  });

  it('qualifying or better includes both main draw and qualifying', () => {
    expect(matchesShow(row('likely at least qualifying', 'would have made qualifying (2026)'), 'singles_qualifying_or_better')).toBe(true);
    expect(matchesShow(row('unlikely', 'would not have got in (2026)'), 'singles_qualifying_or_better')).toBe(false);
  });

  it('doubles entry follows the doubles side only', () => {
    expect(matchesShow(row('unlikely', 'would not have got in (2026)', 'likely in', 'would have got in (2026)'), 'doubles_in')).toBe(true);
    expect(matchesShow(row('likely main draw', 'would have made main draw (2026)', 'unlikely', 'would not have got in (2026)'), 'doubles_in')).toBe(false);
  });

  it('drops events with no singles side when singles is asked for', () => {
    expect(matchesShow(row(null, ''), 'singles_main_draw')).toBe(false);
  });
});

describe('nextDeadline', () => {
  const dl = [
    { draw: 'Singles main draw', date: '2026-12-14', time: 'noon ET' },
    { draw: 'Singles qualifying', date: '2026-12-16', time: 'noon ET' },
    { draw: 'Doubles', date: '2026-11-01', time: 'noon ET' },
  ];

  it('returns the first deadline that has not passed, with the days left', () => {
    expect(nextDeadline(dl, '2026-12-09')).toMatchObject({ draw: 'Singles main draw', date: '2026-12-14', days_left: 5 });
  });

  it('counts a deadline that is today as 0 days', () => {
    expect(nextDeadline(dl, '2026-12-14')).toMatchObject({ date: '2026-12-14', days_left: 0 });
  });

  it('is null once every deadline has passed', () => {
    expect(nextDeadline(dl, '2026-12-20')).toBeNull();
  });
});

describe('a filtered list agrees with the latest real cut', () => {
  it('leaves out an event missed at the latest cut, however good the older seasons were', () => {
    expect(matchesShow(row('unlikely', 'no data', 'likely in', 'would not have got in (2026)'), 'doubles_in')).toBe(false);
    expect(matchesShow(row('likely main draw', 'would not have got in (2026)'), 'singles_main_draw')).toBe(false);
  });
});
