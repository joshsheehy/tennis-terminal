import { describe, expect, it } from 'vitest';
import { forModel } from './compact';

const event = (n: number) => ({
  week_of: '2027-01-04',
  name: `Event ${n}`,
  calendar: 'published',
  singles: { main_draw_record: { made: 1, of: 2, seasons: [{ year: 2026, cut: 700, got_in: false }, { year: 2025, cut: 800, got_in: true }] }, main_or_qualifying_record: null },
  doubles: null,
  cuts_by_season: { '2026': { singles_main: 700 } },
  page_url: 'https://tenniscuts.com/x',
});
const list = (n: number) => JSON.stringify({ events_total: n, events: Array.from({ length: n }, (_, i) => event(i)) });

describe('forModel', () => {
  it('keeps each season once, in short form', () => {
    const out = JSON.parse(forModel('entry_check', list(1), 10_000));
    expect(out.events[0].singles_main).toBe('1 of 2 (2026 cut 700 out, 2025 cut 800 in)');
    expect(out.events[0].cuts_by_season).toBeUndefined();
    expect(out.truncated).toBeUndefined();
  });

  it('stays valid JSON and says so when the list is too long', () => {
    const text = forModel('entry_check', list(200), 4_000);
    expect(text.length).toBeLessThanOrEqual(4_000);
    const out = JSON.parse(text);
    expect(out.truncated).toMatch(/of 200 events/);
  });

  it('leaves other tools and error text alone', () => {
    expect(forModel('my_profile', '{"a":1}', 10)).toBe('{"a":1}');
    expect(forModel('entry_check', 'Error: nope', 10)).toBe('Error: nope');
  });
});
