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

// Sheets ProTennisLive filed under the wrong event. The header is the only tell, and the week is right
// enough to pass the season check, so they are named here and never imported.
const MISFILED_SHEETS = [
  '/posting/2022/2795/mdd.pdf', // Nonthaburi 2's doubles file holds Nonthaburi 3's draw ("Bangkok Open III")
];

export function sheetIsMisfiled(url: string): boolean {
  return MISFILED_SHEETS.some((path) => url.toLowerCase().includes(path));
}
