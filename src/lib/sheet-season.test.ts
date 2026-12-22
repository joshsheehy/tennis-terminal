import { describe, expect, it } from 'vitest';
import { postingYear, sheetIsFromSeason } from './sheet-season';

describe('sheetIsFromSeason', () => {
  const gstaad2025 = 'https://www.protennislive.com/posting/2025/314/mdd.pdf';

  it("refuses last season's sheet for this season's edition (Gstaad 2026 doubles showed 2025)", () => {
    expect(sheetIsFromSeason(gstaad2025, 2026)).toBe(false);
    expect(sheetIsFromSeason(gstaad2025, 2025)).toBe(true);
  });

  it('reads the season through an archive.org wrapper', () => {
    const wayback = `https://web.archive.org/web/20250801000000id_/${gstaad2025}`;
    expect(postingYear(wayback)).toBe(2025);
    expect(sheetIsFromSeason(wayback, 2026)).toBe(false);
  });

  it('does not judge a URL that names no season', () => {
    expect(sheetIsFromSeason('https://example.com/draw.pdf', 2026)).toBe(true);
  });
});
