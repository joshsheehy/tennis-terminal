import { describe, expect, it } from 'vitest';
import { MAX_SAVED_AHEAD, offlinePagePaths, type OfflineEdition } from './offline-pages';

const ed = (slug: string, start: string, level = 'ATP 250', year = 2026): OfflineEdition => ({ slug, start, level, year });
const base = { today: '2026-12-18', currentSeason: 2026, seasons: [2026, 2027], saved: [], signedIn: false };

describe('offlinePagePaths', () => {
  it('keeps the coming weeks, across the new year, and nothing far off', () => {
    const pages = offlinePagePaths({
      ...base,
      schedule: [ed('old', '2026-12-01'), ed('soon', '2027-01-04', 'ATP 250', 2027), ed('far', '2027-03-01', 'ATP 250', 2027)],
    });
    expect(pages).toContain('/tournaments/soon?year=2027');
    expect(pages.join()).not.toContain('old');
    expect(pages.join()).not.toContain('far');
    expect(pages).toEqual(expect.arrayContaining(['/', '/cuts', '/cuts?year=2027']));
    expect(pages).not.toContain('/account');
  });

  it('adds the signed-in pages and saved tournaments however old', () => {
    const pages = offlinePagePaths({ ...base, signedIn: true, schedule: [], saved: [ed('mine', '2026-03-02')] });
    expect(pages).toEqual(expect.arrayContaining(['/account', '/expenses', '/tournaments/mine']));
  });

  it('saves one page per tournament and never drops the Tour for ITF events', () => {
    const itf = Array.from({ length: 400 }, (_, i) => ed(`itf-${i}`, '2026-12-21', 'ITF M15'));
    const pages = offlinePagePaths({
      ...base,
      saved: [ed('mine', '2026-12-28')],
      schedule: [...itf, ed('mine', '2026-12-28'), ed('later-tour', '2027-01-18', 'ATP Challenger 75', 2027)],
    });
    expect(pages).toHaveLength(MAX_SAVED_AHEAD);
    expect(pages.filter((p) => p.startsWith('/tournaments/mine'))).toHaveLength(1);
    expect(pages).toContain('/tournaments/later-tour?year=2027');
  });
});
