import { ALL_EDITIONS } from './tournament-data';
import { airportFor } from './city-airports';
import { googleFlightsResultsUrl } from './google-flights-tfs';

// Shared link builders for tournament artefacts (ProTennisLive detail sheets)
// and travel. Used by the tournament detail page and the schedule summary.

export function isChallengerLevel(level: string): boolean {
  return level.toLowerCase().includes('challenger');
}

export function isAtpTourLevel(level: string): boolean {
  return /\batp\s*(250|500|1000)\b/i.test(level);
}

// Detail sheets (ds.pdf) only exist for ATP Tour + Challenger ProTennisLive
// postings — Grand Slams, ITF and team events have none.
export function levelGetsDetailSheet(level: string): boolean {
  return isChallengerLevel(level) || isAtpTourLevel(level);
}

// Most recent ProTennisLive code we know for a slug, from the static catalogue.
export function getProtennisliveCodeForSlug(slug: string): string | null {
  let bestCode: string | null = null;
  let bestYear = -Infinity;
  for (const entry of ALL_EDITIONS) {
    if (entry.tournament.slug !== slug) continue;
    if (!entry.edition.protennislive_code) continue;
    if (entry.edition.year > bestYear) {
      bestYear = entry.edition.year;
      bestCode = entry.edition.protennislive_code;
    }
  }
  return bestCode;
}

const PTL_CODE_IN_URL = /protennislive\.com\/posting\/\d{4}\/(\d+)/i;

export function ptlCodeFromUrl(url: string | null | undefined): string | null {
  return (url ?? '').match(PTL_CODE_IN_URL)?.[1] ?? null;
}

// Recover a ProTennisLive code: prefer the static catalogue, else the code
// embedded in the DB source_url for calendar-discovered events.
export function resolveProTennisLiveCode(
  slug: string,
  sourceUrl: string | null | undefined
): string | null {
  return getProtennisliveCodeForSlug(slug) ?? ptlCodeFromUrl(sourceUrl);
}

/**
 * The code for a tournament, from any URL its editions carry.
 *
 * The code belongs to the tournament, not to one edition — Prague is 600 every
 * year and Open de Vendée is 6857 every year — so a code found anywhere serves
 * every edition.
 *
 * Looking only at the catalogue and one edition's own source_url was too
 * narrow. A tournament missing from the catalogue lost its detail-sheet link on
 * every edition except whichever one happened to be imported from a
 * ProTennisLive URL: Open de Vendée offered a sheet for 2022 and nothing for
 * 2024, 2025 or 2026, while the same page linked the 2025 draw sheet under that
 * very code. The cut snapshots held it and nothing looked.
 *
 * @param candidateUrls URLs from the tournament's editions and cut snapshots,
 *   newest first — the most recent code is the one most likely still current.
 */
export function resolveTournamentPtlCode(
  slug: string,
  candidateUrls: Array<string | null | undefined>
): string | null {
  const fromCatalogue = getProtennisliveCodeForSlug(slug);
  if (fromCatalogue) return fromCatalogue;
  for (const url of candidateUrls) {
    const code = ptlCodeFromUrl(url);
    if (code) return code;
  }
  return null;
}

// Official ProTennisLive fact/detail sheet: /posting/{year}/{code}/ds.pdf.
export function detailSheetUrl(code: string, year: number): string {
  return `https://www.protennislive.com/posting/${year}/${code}/ds.pdf`;
}

// The detail-sheet URL for an edition, or null when the level/level code can't
// have one.
export function detailSheetUrlForEdition(edition: {
  level: string;
  slug: string;
  year: number;
  source_url?: string | null;
}): string | null {
  if (!levelGetsDetailSheet(edition.level)) return null;
  const code = resolveProTennisLiveCode(edition.slug, edition.source_url);
  return code ? detailSheetUrl(code, edition.year) : null;
}

// The Friday immediately before a date — the natural travel day for the
// weekend ahead of a Monday main draw. Returns null if unparseable. A date
// that already falls on a Friday maps to the previous Friday (a week earlier).
//
// Accepts a Date object as well as a 'YYYY-MM-DD' string: pg returns a `date`
// column as a native Date at runtime regardless of what the TypeScript row
// type claims, and appending "T00:00:00Z" to a stringified Date (rather than
// an ISO date string) produces garbage that silently parses to Invalid Date.
// That was the actual "random dates" bug — not a wrong Friday, but no Friday
// at all: this returned null, googleFlightsUrl dropped the date param
// entirely, and Google Flights picked whatever date it felt like.
function calendarDay(date: string | Date): string {
  return date instanceof Date
    ? `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
    : date.slice(0, 10);
}

export function fridayBefore(startDate: string | Date | null | undefined): string | null {
  if (!startDate) return null;
  const iso = calendarDay(startDate);
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  const dow = d.getUTCDay(); // 0 Sun … 5 Fri … 6 Sat
  const back = ((dow - 5 + 7) % 7) || 7;
  return new Date(d.getTime() - back * 86400000).toISOString().slice(0, 10);
}

// The date to search flights on for the leg into a tournament: the Friday
// before it. Mid-tournament that Friday may already be gone while the next
// event hasn't started, and a past date finds nothing, so use today instead.
export function travelDate(
  startDate: string | Date | null | undefined,
  today: string = new Date().toISOString().slice(0, 10)
): string | null {
  const friday = fridayBefore(startDate);
  if (!friday || friday >= today) return friday;
  return calendarDay(startDate!) >= today ? today : friday;
}

// A flight search link for a leg — the real Google Flights results page when
// we can build one, otherwise a plain search as a fallback that still says
// exactly what's needed.
//
// The real page (google-flights-tfs.ts) needs a departure date and an actual
// IATA airport code on both ends — city-airports.ts is deliberately a small,
// hand-verified list, not a guess at scale, so most cities aren't on it yet.
// google.com/travel/flights?q=<free text>, which this used to point at for
// everyone, no longer parses its query at all: loaded that exact URL in a
// real browser and got both city fields blank, no date, "Round trip" still
// selected. That's what a user reported as "came up with Toulouse to
// nowhere" — Google's own fallback for a query it never read, not anything
// derived from our data. google.com/search?q=... still runs the same free
// text through Google's general language understanding and surfaces a
// flights result inline, so that's the fallback for a city not in the
// registry rather than reviving the dead endpoint.
//
// "One-way" leads the fallback query and is baked into the real page's
// trip_type field, since each leg of a swing is a one-way hop to the next
// stop, not a round trip. The date pins to the Friday between the two
// tournaments when we know it.
type Coords = { latitude?: number | null; longitude?: number | null } | null | undefined;

export function googleFlightsUrl(
  fromCity: string,
  toCity: string,
  dateISO?: string | null,
  fromCoords?: Coords,
  toCoords?: Coords
): string {
  if (dateISO) {
    const fromIata = airportFor(fromCity, fromCoords);
    const toIata = airportFor(toCity, toCoords);
    if (fromIata && toIata) return googleFlightsResultsUrl(fromIata, toIata, dateISO);
  }
  const q = dateISO
    ? `one-way flights to ${toCity} from ${fromCity} on ${dateISO}`
    : `one-way flights to ${toCity} from ${fromCity}`;
  return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
}
