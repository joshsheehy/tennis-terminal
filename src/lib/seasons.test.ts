import { describe, expect, it } from 'vitest';
import { AVAILABLE_SEASONS, CURRENT_SEASON, LATEST_SEASON, currentSeasonOn, isAvailableSeason, seasonsOn } from './seasons';

describe('LATEST_SEASON', () => {
  // A tournament first listed for next season has no edition at or below
  // CURRENT_SEASON, so its page must look up editions up to LATEST_SEASON or it 404s.
  it('is the newest served season and never behind the current one', () => {
    expect(LATEST_SEASON).toBe(Math.max(...AVAILABLE_SEASONS));
    expect(LATEST_SEASON).toBeGreaterThanOrEqual(CURRENT_SEASON);
    expect(isAvailableSeason(LATEST_SEASON)).toBe(true);
  });
});

describe('seasons follow the date', () => {
  const on = (day: string) => new Date(`${day}T12:00:00Z`);
  it('opens on the next season in late December', () => {
    expect(currentSeasonOn(on('2027-12-20'))).toBe(2027);
    expect(currentSeasonOn(on('2027-12-23'))).toBe(2028);
    expect(currentSeasonOn(on('2028-01-05'))).toBe(2028);
  });
  it('lists next season from mid-October', () => {
    expect(seasonsOn(on('2027-10-01'))[0]).toBe(2027);
    expect(seasonsOn(on('2027-10-25'))[0]).toBe(2028);
    expect(seasonsOn(on('2027-10-25')).at(-1)).toBe(2022);
  });
});
