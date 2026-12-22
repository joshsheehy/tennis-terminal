import { describe, expect, it } from 'vitest';
import { trendCut } from './trend-cut';
import type { CutoffSnapshot } from './types';

const c = (over: Partial<CutoffSnapshot>) => over as CutoffSnapshot;

describe('trendCut', () => {
  it('plots the after-alternates rank the table shows', () => {
    expect(trendCut(c({ last_direct_acceptance_rank: 300, last_alternate_rank: 315, after_alt_rank: 335 }), 'singles')).toBe(335);
  });
  it('falls back to the last alternate, then the direct acceptance', () => {
    expect(trendCut(c({ last_direct_acceptance_rank: 300, last_alternate_rank: 315 }), 'singles')).toBe(315);
    expect(trendCut(c({ last_direct_acceptance_rank: 300 }), 'singles')).toBe(300);
  });
  it('ignores an alternate who climbed above the cut or has no singles rank', () => {
    expect(trendCut(c({ last_direct_acceptance_rank: 300, after_alt_rank: 250 }), 'singles')).toBe(300);
    expect(trendCut(c({ last_direct_acceptance_rank: 300, last_alternate_rank: 900, alt_unranked: true }), 'singles')).toBe(300);
  });
  it('keeps the advance cut for Challenger doubles', () => {
    expect(trendCut(c({ challenger_doubles_advanced_cut_rank: 500, after_alt_rank: 700 }), 'doubles')).toBe(500);
  });
});
