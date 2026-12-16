// Narrowing an entry check to what the player asked for ("only the main draws I would have made").
// Pure, so it is tested without a database.

export type Show = 'all' | 'singles_main_draw' | 'singles_qualifying_or_better' | 'doubles_in';

type Side = { verdict: string; against_latest_cut: string } | null;
export type FilterableRow = { singles: Side; doubles: Side };

/**
 * A plain fact about the latest cut on record wins over the percentage: if the ranking would have made the main
 * draw at that cut, it counts. Otherwise the percentage's verdict decides.
 */
export function matchesShow(row: FilterableRow, show: Show): boolean {
  const s = row.singles;
  const d = row.doubles;
  switch (show) {
    case 'all':
      return true;
    case 'singles_main_draw':
      return Boolean(s && (s.against_latest_cut.startsWith('would have made main draw') || s.verdict === 'likely main draw'));
    case 'singles_qualifying_or_better':
      return Boolean(s && (s.against_latest_cut.startsWith('would have made') || s.verdict === 'likely main draw' || s.verdict === 'likely at least qualifying'));
    case 'doubles_in':
      return Boolean(d && (d.against_latest_cut.startsWith('would have got in') || d.verdict === 'likely in'));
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
