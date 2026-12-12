import { describe, expect, it } from 'vitest';
import { AVAILABLE_SEASONS, CURRENT_SEASON, LATEST_SEASON, isAvailableSeason } from './seasons';

describe('LATEST_SEASON', () => {
  // A tournament first listed for next season has no edition at or below
  // CURRENT_SEASON, so its page must look up editions up to LATEST_SEASON or it 404s.
  it('is the newest served season and never behind the current one', () => {
    expect(LATEST_SEASON).toBe(Math.max(...AVAILABLE_SEASONS));
    expect(LATEST_SEASON).toBeGreaterThanOrEqual(CURRENT_SEASON);
    expect(isAvailableSeason(LATEST_SEASON)).toBe(true);
  });
});
