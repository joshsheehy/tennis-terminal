import { describe, it, expect } from 'vitest';
import {
  fridayBefore,
  googleFlightsUrl,
  ptlCodeFromUrl,
  resolveTournamentPtlCode,
  travelDate,
} from './tournament-links';

describe('travelDate', () => {
  // The next event starts Mon 2026-11-30; its Friday before is 2026-11-27.
  it('is the Friday before while that is still ahead', () => {
    expect(travelDate('2026-11-30', '2026-11-24')).toBe('2026-11-27');
    expect(travelDate('2026-11-30', '2026-11-27')).toBe('2026-11-27');
  });

  it('is today when the Friday has passed but the event has not started', () => {
    expect(travelDate('2026-11-30', '2026-11-28')).toBe('2026-11-28');
    expect(travelDate(new Date(Date.UTC(2026, 10, 30)), '2026-11-29')).toBe('2026-11-29');
  });

  it('leaves finished legs on their Friday', () => {
    expect(travelDate('2026-11-30', '2026-12-05')).toBe('2026-11-27');
  });

  it('has no date for an undated event', () => {
    expect(travelDate(null, '2026-11-28')).toBeNull();
  });
});

describe('fridayBefore', () => {
  it('returns the Friday before a Monday start', () => {
    // 2026-07-13 is a Monday → 2026-07-10 is the Friday before.
    expect(fridayBefore('2026-07-13')).toBe('2026-07-10');
  });

  it('returns the previous Friday when the start is itself a Friday', () => {
    expect(fridayBefore('2026-07-10')).toBe('2026-07-03');
  });

  it('handles a Sunday start', () => {
    // 2026-07-12 is a Sunday → 2026-07-10.
    expect(fridayBefore('2026-07-12')).toBe('2026-07-10');
  });

  it('returns null for missing/invalid dates', () => {
    expect(fridayBefore(null)).toBeNull();
    expect(fridayBefore('not-a-date')).toBeNull();
  });

  it('handles a Date object the same as its equivalent ISO string', () => {
    // pg returns a `date` column as a native Date at runtime regardless of
    // what the row's TypeScript type claims. This was the actual "the
    // flight link shows a random date" bug: appending "T00:00:00Z" to a
    // stringified Date (not an ISO date string) parses to Invalid Date,
    // fridayBefore returned null, and googleFlightsUrl silently dropped the
    // date param, leaving Google Flights to pick its own.
    expect(fridayBefore(new Date(Date.UTC(2026, 6, 13)))).toBe(fridayBefore('2026-07-13'));
    expect(fridayBefore(new Date(Date.UTC(2026, 6, 13)))).toBe('2026-07-10');
  });
});

describe('googleFlightsUrl', () => {
  it('pins the one-way date when given', () => {
    const url = googleFlightsUrl('Cary', 'Newport', '2026-07-10');
    expect(decodeURIComponent(url)).toContain(
      'one-way flights to Newport from Cary on 2026-07-10'
    );
  });

  it('omits the date clause when none is given', () => {
    const url = googleFlightsUrl('Cary', 'Newport');
    expect(decodeURIComponent(url)).toContain('one-way flights to Newport from Cary');
    expect(url).not.toContain('%20on%20');
  });

  it('goes through plain web search, not the travel/flights mini-app', () => {
    // travel/flights?q=... stopped parsing its query entirely — loading it
    // directly in a real browser came back with both city fields blank, no
    // date, and "Round trip" still selected. Regular web search still runs
    // the query through Google's general language understanding and surfaces
    // a flights result inline, so that's the endpoint this has to hit.
    const url = googleFlightsUrl('Cary', 'Newport', '2026-07-10');
    expect(url.startsWith('https://www.google.com/search?q=')).toBe(true);
    expect(url).not.toContain('travel/flights');
  });

  it('uses the real Google Flights results page when both cities have a known airport', () => {
    // Rennes and Saint-Tropez are both in city-airports.ts (RNS, NCE). This is
    // the exact pair a user hit the search fallback on — verified live that
    // this specific tfs value opens a real results page with both airports
    // and "One way" read back correctly.
    const url = googleFlightsUrl('Rennes', 'Saint-Tropez', '2026-09-18');
    expect(url).toBe(
      'https://www.google.com/travel/flights/search?tfs=CBwQAhoeEgoyMDI2LTA5LTE4agcIARIDUk5TcgcIARIDTkNFQAFIAXABmAEC&hl=en&gl=US&curr=USD'
    );
  });

  it('falls back to search when a date is missing even with known airports', () => {
    // The real page needs a departure date; there is no verified no-date
    // behavior for it, so treat "no date" the same as "no airport code."
    const url = googleFlightsUrl('Rennes', 'Saint-Tropez');
    expect(url.startsWith('https://www.google.com/search?q=')).toBe(true);
  });
});

describe('resolveTournamentPtlCode', () => {
  // Open de Vendée is absent from the static catalogue, and only its 2022
  // edition was imported from a ProTennisLive URL. Reading one edition at a
  // time left every other year without a detail-sheet link.
  it('finds the code on any edition, not just the one being rendered', () => {
    expect(
      resolveTournamentPtlCode('open-de-vendee', [
        null,
        null,
        'https://www.protennislive.com/posting/2022/6857/mds.pdf',
      ])
    ).toBe('6857');
  });

  it('takes the first code offered, so callers control precedence by order', () => {
    expect(
      resolveTournamentPtlCode('unknown-slug', [
        'https://www.protennislive.com/posting/2026/600/ds.pdf',
        'https://www.protennislive.com/posting/2022/999/mds.pdf',
      ])
    ).toBe('600');
  });

  it('is null when nothing carries a code', () => {
    expect(resolveTournamentPtlCode('unknown-slug', [null, 'https://example.com/x.pdf'])).toBeNull();
    expect(resolveTournamentPtlCode('unknown-slug', [])).toBeNull();
  });
});

describe('ptlCodeFromUrl', () => {
  it('reads the code out of any posting URL, whatever the filename', () => {
    expect(ptlCodeFromUrl('https://www.protennislive.com/posting/2026/3009/ds.pdf')).toBe('3009');
    expect(ptlCodeFromUrl('https://www.protennislive.com/posting/2025/496/qs.pdf')).toBe('496');
  });

  it('ignores anything that is not a posting URL', () => {
    expect(ptlCodeFromUrl('https://www.atptour.com/en/scores/archive/x/2909/2025')).toBeNull();
    expect(ptlCodeFromUrl(null)).toBeNull();
  });
});
