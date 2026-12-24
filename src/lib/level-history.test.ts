import { describe, expect, it } from 'vitest';
import { LEVEL_HISTORY } from './level-history';
import { ALL_EDITIONS } from './tournament-data';

describe('LEVEL_HISTORY', () => {
  it('names tournaments that are in the catalogue at a different level from that year on', () => {
    for (const rule of LEVEL_HISTORY) {
      const later = ALL_EDITIONS.filter((e) => e.tournament.slug === rule.slug && e.edition.year >= rule.beforeYear);
      expect(later.length, rule.slug).toBeGreaterThan(0);
      for (const e of later) expect(e.edition.level, `${rule.slug} ${e.edition.year}`).not.toBe(rule.level);
    }
  });

  it('agrees with any catalogue row from before the change', () => {
    for (const rule of LEVEL_HISTORY) {
      const earlier = ALL_EDITIONS.filter((e) => e.tournament.slug === rule.slug && e.edition.year < rule.beforeYear);
      for (const e of earlier) expect(e.edition.level, `${rule.slug} ${e.edition.year}`).toBe(rule.level);
    }
  });
});
