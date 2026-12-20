// Narrowing an entry check to what the player asked for ("only the main draws I would have made").
// Pure, so it is tested without a database.

export type Show = 'all' | 'singles_main_draw' | 'singles_qualifying_or_better' | 'doubles_in';

type Side = { verdict: string; against_latest_cut: string } | null;
export type FilterableRow = { singles: Side; doubles: Side };

/**
 * The latest real cut on record decides: the event is listed only if the ranking would have got in at that cut.
 * The record over earlier seasons is used only when there is no cut to compare with, so a filtered list always
 * agrees with the counted totals.
 */
export function matchesShow(row: FilterableRow, show: Show): boolean {
  if (show === 'all') return true;
  const side = show === 'doubles_in' ? row.doubles : row.singles;
  if (!side) return false;
  const cut = side.against_latest_cut;
  const known = cut !== 'no data';
  switch (show) {
    case 'singles_main_draw':
      return known ? cut.startsWith('would have made main draw') : side.verdict === 'likely main draw';
    case 'singles_qualifying_or_better':
      return known ? cut.startsWith('would have made') : side.verdict === 'likely main draw' || side.verdict === 'likely at least qualifying';
    case 'doubles_in':
      return known ? !cut.startsWith('would not') : side.verdict === 'likely in';
  }
}

export type DeadlineLike = { draw: string; date: string; time: string };

/** The first entry deadline that has not passed, with how many days are left. */
export function nextDeadline(deadlines: DeadlineLike[], today: string): (DeadlineLike & { days_left: number }) | null {
  const upcoming = deadlines.filter((d) => d.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0];
  if (!upcoming) return null;
  const days = Math.round((Date.parse(`${upcoming.date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return { ...upcoming, days_left: days };
}

// ------------------------------------------------------------------ "would have got in N of the last M years"
export type SeasonCutsLike = { singles_main?: number; singles_qualifying?: number; doubles?: number; doubles_qualifying?: number };
export type Track = { made: number; of: number; seasons: { year: number; cut: number; got_in: boolean }[] };

/**
 * For each of the most recent seasons (up to `limit`, no later than `maxYear`) that has a real cut for this draw,
 * would `rank` have got in? A lower ranking number is better, so the ranking gets in when it is at or below the cut.
 * Newest season first. null when there is no ranking or no season with a cut.
 */
export function track(
  history: Record<number, SeasonCutsLike>,
  pick: (s: SeasonCutsLike) => number | undefined,
  rank: number | null,
  maxYear: number,
  limit = 5
): Track | null {
  if (rank == null) return null;
  const seasons: Track['seasons'] = [];
  for (const y of Object.keys(history).map(Number).filter((n) => n <= maxYear).sort((a, b) => b - a)) {
    const cut = pick(history[y]);
    if (cut != null) seasons.push({ year: y, cut, got_in: rank <= cut });
    if (seasons.length === limit) break;
  }
  return seasons.length ? { made: seasons.filter((s) => s.got_in).length, of: seasons.length, seasons } : null;
}

/** Singles "main draw or at least qualifying": the looser of the two cuts that season. */
export const mainOrQualifying = (s: SeasonCutsLike): number | undefined =>
  s.singles_main == null && s.singles_qualifying == null ? undefined : Math.max(s.singles_main ?? 0, s.singles_qualifying ?? 0);

/**
 * Doubles "main draw or at least qualifying" (only ATP 500s hold a doubles qualifying draw). Counted only over
 * seasons with a qualifying cut on record: without one, missing the main draw says nothing about qualifying.
 */
export const doublesMainOrQualifying = (s: SeasonCutsLike): number | undefined =>
  s.doubles_qualifying == null ? undefined : Math.max(s.doubles ?? 0, s.doubles_qualifying);

/** One word for the record: how often, over the seasons on record, this ranking would have got in. */
export function verdictFromRecord(main: Track | null, either: Track | null): 'likely main draw' | 'likely at least qualifying' | 'borderline' | 'unlikely' | null {
  if (!main && !either) return null;
  const share = (t: Track | null) => (t ? t.made / t.of : 0);
  if (main && main.of >= 2 && share(main) >= 0.75) return 'likely main draw';
  if (either && either.of >= 2 && share(either) >= 0.75) return 'likely at least qualifying';
  if (Math.max(share(main), share(either)) >= 0.35) return 'borderline';
  return 'unlikely';
}
