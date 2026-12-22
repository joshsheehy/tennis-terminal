// A ProTennisLive posting URL names the season it belongs to: /posting/<year>/<code>/<sheet>.pdf, and that
// year is the ATP season (a 30 December start is posted under the new season), so it must equal the
// edition's year. Accepting a neighbouring year's sheet stored last year's cut against this year's edition
// whenever this year's box was empty or not yet posted -- and the draw then no longer counted as missing,
// so the right sheet was never fetched again.

export function postingYear(url: string): number | null {
  const m = url.match(/\/posting\/(\d{4})\/\d+\//);
  return m ? Number(m[1]) : null;
}

/** False only when the URL names a different season. A URL with no posting year is left to other checks. */
export function sheetIsFromSeason(url: string, year: number): boolean {
  const posted = postingYear(url);
  return posted === null || posted === year;
}
