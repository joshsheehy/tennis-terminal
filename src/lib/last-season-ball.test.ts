import { describe, expect, it, vi } from 'vitest';

vi.mock('./db', () => ({ pool: {} }));

import { ballToShow } from './edition-conditions';

describe('ball on the card', () => {
  it('prefers this season, else last season labelled with its year', () => {
    expect(ballToShow('Dunlop Fort', 'Wilson US Open', 2027)).toBe('Dunlop Fort');
    expect(ballToShow(null, 'Wilson US Open', 2027)).toBe('Wilson US Open (2026)');
    expect(ballToShow(null, null, 2027)).toBeNull();
  });
});
