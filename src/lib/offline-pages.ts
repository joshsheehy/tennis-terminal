// Which pages the app saves ahead of time, so they open with no connection even
// if they were never tapped. Cut numbers live on each tournament's page.

export type OfflineEdition = {
  slug: string;
  year: number;
  level: string;
  /** YYYY-MM-DD */
  start: string;
};

export const DAYS_BEHIND = 7;
export const DAYS_AHEAD = 42;
export const MAX_SAVED_AHEAD = 200;

const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export function offlinePagePaths(input: {
  today: string;
  currentSeason: number;
  seasons: number[];
  /** Every edition in those seasons. */
  schedule: OfflineEdition[];
  /** The signed-in person's saved tournaments. */
  saved: OfflineEdition[];
  signedIn: boolean;
}): string[] {
  const { today, currentSeason, seasons, schedule, saved, signedIn } = input;
  const from = addDays(today, -DAYS_BEHIND);
  const to = addDays(today, DAYS_AHEAD);
  const tournament = (e: OfflineEdition) => `/tournaments/${e.slug}${e.year === currentSeason ? '' : `?year=${e.year}`}`;

  const upcoming = schedule.filter((e) => e.start >= from && e.start <= to).sort((a, b) => a.start.localeCompare(b.start));
  // ITF events outnumber the rest many times over; they must not push the
  // Tour and Challenger weeks past the limit.
  const itf = (e: OfflineEdition) => (e.level.startsWith('ITF') ? 1 : 0);
  const wanted = [
    ...[...saved].sort((a, b) => b.start.localeCompare(a.start)),
    ...upcoming.sort((a, b) => itf(a) - itf(b)),
  ];

  const pages = new Set<string>(['/', '/cuts', ...seasons.map((year) => `/cuts?year=${year}`)]);
  if (signedIn) pages.add('/account').add('/expenses');

  // One page covers every season of a tournament.
  const slugs = new Set<string>();
  for (const edition of wanted) {
    if (pages.size >= MAX_SAVED_AHEAD) break;
    if (slugs.has(edition.slug)) continue;
    slugs.add(edition.slug);
    pages.add(tournament(edition));
  }
  return [...pages];
}
