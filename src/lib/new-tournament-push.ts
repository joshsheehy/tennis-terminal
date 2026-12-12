import type { PushMessage } from './apns';
import { categoryForLevel, type Category } from './entry-deadlines';
import type { NewTournament } from './new-tournament-message';

// The push version of "new tournaments just landed on the schedule": one
// notification per person per run, listing what was added. Pure, so the wording
// and the who-gets-what rule are testable without a database or APNs.
//
// Only ATP-tour and Challenger additions are pushed (that is the option's
// promise: "new ATPs / Challengers"). A person's own tour picks still apply,
// so someone who only follows Challengers is not buzzed for a new ATP 250.

export type FreshTournament = NewTournament & { editionId: string };

const MAX_NAMED = 3;

/** Does this person's tour selection cover a new tournament at this level? */
export function wantsNewTournament(categories: Category[], level: string): boolean {
  const category = categoryForLevel(level);
  return (category === 'atp' || category === 'challenger') && categories.includes(category);
}

/** True once the event has started: a late addition isn't news worth a buzz. */
export function hasStarted(startDate: string, today: string): boolean {
  return startDate < today;
}

function shortDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function sortSoonest(rows: FreshTournament[]): FreshTournament[] {
  return [...rows].sort((a, b) => a.startDate.localeCompare(b.startDate) || a.name.localeCompare(b.name));
}

/** The notification for what was just added, or null when there is nothing. */
export function newTournamentPushMessage(rows: FreshTournament[]): PushMessage | null {
  if (rows.length === 0) return null;
  const sorted = sortSoonest(rows);
  const first = sorted[0];

  const kinds = new Set(sorted.map((t) => categoryForLevel(t.level)));
  const noun = kinds.size === 1 && kinds.has('challenger') ? 'Challenger' : kinds.size === 1 && kinds.has('atp') ? 'ATP' : 'tournament';
  const title =
    sorted.length === 1
      ? `New ${noun === 'tournament' ? 'tournament' : noun} on the schedule`
      : `${sorted.length} new ${noun === 'tournament' ? 'tournaments' : noun === 'ATP' ? 'ATP events' : 'Challengers'} on the schedule`;

  const named = sorted.slice(0, MAX_NAMED).map((t) => `${t.name} (${shortDay(t.startDate)})`);
  const extra = sorted.length - named.length;
  const body = extra > 0 ? `${named.join(', ')} +${extra} more` : named.join(', ');

  return {
    title,
    body,
    // One event opens its own page; several open the season's calendar. Both
    // carry ?year= so an event first listed for next season opens on that
    // season instead of the current one.
    url:
      sorted.length === 1
        ? `/tournaments/${encodeURIComponent(first.slug)}?year=${first.year}`
        : `/cuts?year=${first.year}`,
    collapseId: `newtournaments:${first.editionId}`,
  };
}

/** Dedupe key for one person and one edition (shared alert_sends / push_device_sends logs). */
export function newTournamentKey(editionId: string): string {
  return `push:newtour:${editionId}`;
}
