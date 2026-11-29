import { describe, expect, it } from 'vitest';
import { inPeriod, periodSlug, resolvePeriod } from './report-period';

const TODAY = '2026-11-29';

describe('resolvePeriod', () => {
  it('defaults to the latest season with anything logged', () => {
    expect(resolvePeriod({}, [2025, 2024], TODAY)).toMatchObject({ from: '2025-01-01', to: '2025-12-31', label: '2025 season' });
    expect(resolvePeriod({}, [], TODAY).label).toBe('2026 season');
  });
  it('handles a season and the last three months', () => {
    expect(resolvePeriod({ period: '2024' }, [2026], TODAY).label).toBe('2024 season');
    expect(resolvePeriod({ period: '3m' }, [2026], TODAY)).toMatchObject({ from: '2026-08-29', to: TODAY, label: 'Last 3 months' });
  });
  it('takes custom dates either way round', () => {
    const p = resolvePeriod({ period: 'custom', from: '2026-11-01', to: '2026-09-01' }, [2026], TODAY);
    expect(p).toMatchObject({ from: '2026-09-01', to: '2026-11-01', label: 'Sep 1 – Nov 1, 2026' });
    expect(periodSlug(p)).toBe('2026-09-01-to-2026-11-01');
    expect(inPeriod('2026-09-01', p)).toBe(true);
    expect(inPeriod('2026-11-02', p)).toBe(false);
  });
  it('falls back on junk or an absurd span', () => {
    for (const input of [{ period: 'custom', from: 'x', to: '2026-01-01' }, { period: 'custom', from: '2000-01-01', to: '2026-01-01' }, { period: 'all' }]) {
      expect(resolvePeriod(input, [2026], TODAY).key).toBe('2026');
    }
  });
});
