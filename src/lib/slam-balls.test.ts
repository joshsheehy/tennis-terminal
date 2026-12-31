import { describe, expect, it } from 'vitest';
import { slamBall } from './slam-balls';

describe('slamBall', () => {
  it('names the main draw ball and says so on qualifying', () => {
    expect(slamBall('wimbledon-london', 2027)).toBe('Slazenger Wimbledon');
    expect(slamBall('us-open-qualifying-new-york', 2026)).toBe('Wilson US Open Extra Duty (main draw ball)');
    expect(slamBall('australian-open-melbourne', 2028)).toBe('Dunlop Australian Open (2027)');
    expect(slamBall('winston-salem-open-winston-salem', 2027)).toBeNull();
  });
});
