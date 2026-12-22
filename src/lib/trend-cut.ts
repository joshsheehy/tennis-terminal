import type { CutoffSnapshot } from './types';

/**
 * The one number the tournament trend chart plots for a year, matching the cuts table beside it:
 * the lowest rank that got in, counting alternates. An alternate who climbed above the cut, or one
 * with no singles ranking, changes nothing. Challenger doubles plots the advance-entry team cut.
 */
export function trendCut(c: CutoffSnapshot, event: 'singles' | 'doubles'): number | null {
  const direct = c.last_direct_acceptance_rank ?? null;
  const afterAlt = c.after_alt_rank ?? c.last_alternate_rank ?? null;
  if (event === 'doubles' && c.challenger_doubles_advanced_cut_rank != null) {
    return c.challenger_doubles_advanced_cut_rank;
  }
  if (c.alt_unranked && direct != null) return direct;
  if (direct == null) return afterAlt;
  return afterAlt != null ? Math.max(direct, afterAlt) : direct;
}

/**
 * The "N after alts" figure under a cut in the tournament table: only when an alternate got in below the
 * last direct acceptance. Display information; entry verdicts do not use it.
 */
export function afterAltsRank(c: CutoffSnapshot): number | null {
  const direct = c.last_direct_acceptance_rank ?? null;
  const afterAlt = c.after_alt_rank ?? c.last_alternate_rank ?? null;
  if (c.alt_unranked || afterAlt == null) return null;
  return direct == null || afterAlt > direct ? afterAlt : null;
}
