import { describe, expect, it } from 'vitest';
import { FIRST_SEASONS } from './first-season';
import { ALL_EDITIONS } from './tournament-data';

describe('FIRST_SEASONS', () => {
  it('names catalogue tournaments that start in that season and no earlier', () => {
    for (const rule of FIRST_SEASONS) {
      const years = ALL_EDITIONS.filter((e) => e.tournament.slug === rule.slug).map((e) => e.edition.year);
      expect(years.length, rule.slug).toBeGreaterThan(0);
      expect(Math.min(...years), rule.slug).toBe(rule.year);
    }
  });
});
