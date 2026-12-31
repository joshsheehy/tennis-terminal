// Single source of truth for which ATP seasons the app serves. Both seasons
// follow the date, so nothing here is edited at the turn of the year.

const FIRST_SEASON = 2022;
const DAY = 86_400_000;

// The year's last events are over by about 20 December: the site opens on the
// next season ten days before New Year.
export function currentSeasonOn(now: Date): number {
  return new Date(now.getTime() + 10 * DAY).getUTCFullYear();
}

// Next season's calendar is published in the autumn, so it is listed (ahead of
// becoming current) from mid-October.
export function latestSeasonOn(now: Date): number {
  return new Date(now.getTime() + 75 * DAY).getUTCFullYear();
}

export function seasonsOn(now: Date): number[] {
  const latest = latestSeasonOn(now);
  return Array.from({ length: latest - FIRST_SEASON + 1 }, (_, i) => latest - i);
}

export let CURRENT_SEASON = currentSeasonOn(new Date());

/** Seasons with imported data, newest first (display order for the picker). */
export const AVAILABLE_SEASONS: number[] = seasonsOn(new Date());

export const EARLIEST_SEASON = FIRST_SEASON;

/**
 * The newest season the app serves, which runs ahead of CURRENT_SEASON each
 * winter once next year's calendar is imported. Anything that looks up a
 * tournament's editions must cap at this, not CURRENT_SEASON: a tournament
 * first listed for next season has no edition at or below CURRENT_SEASON, so
 * capping there made its page 404 the moment it was announced.
 */
export let LATEST_SEASON = AVAILABLE_SEASONS[0];

export function isAvailableSeason(year: number): boolean {
  return AVAILABLE_SEASONS.includes(year);
}

// The server runs for weeks between deploys, so it re-reads the date hourly.
function refreshSeasons(now: Date): void {
  CURRENT_SEASON = currentSeasonOn(now);
  AVAILABLE_SEASONS.splice(0, AVAILABLE_SEASONS.length, ...seasonsOn(now));
  LATEST_SEASON = AVAILABLE_SEASONS[0];
}

const timer: unknown = setInterval(() => refreshSeasons(new Date()), DAY / 24);
(timer as { unref?: () => void }).unref?.();
