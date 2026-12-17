// "What is <player> defending?": find a player by name in the weekly ATP lists TennisCuts already stores (the same
// public data as the player search on the site) and build their points book from the stored breakdown. It never reads
// the saved owner profile, so it is safe for every account.

import { searchPlayers, type PlayerEntry } from '../players';
import { getBreakdowns, getPlayerIndex } from '../player-store';
import { buildProfile, type BreakdownRow } from './live-profile';
import { profileSummary } from './planner';

const line = (p: PlayerEntry) => ({
  name: p.name,
  country: p.country,
  atp_id: p.atpId,
  singles_rank: p.singles?.rank ?? null,
  doubles_rank: p.doubles?.rank ?? null,
});

export async function playerProfile(a: { name: string; atp_id?: string }, today?: string) {
  const { index } = await getPlayerIndex();
  const wanted = (a.atp_id ?? '').trim().toUpperCase();
  const hits = wanted ? index.filter((p) => p.atpId === wanted) : searchPlayers(index, a.name, 6);
  if (hits.length === 0) {
    return { found: false, message: `No ranked player matches "${a.name}". Ask for the full name as ATP writes it, or try a different spelling.` };
  }
  // Only go ahead on a single clear match; otherwise let the player say which one they mean.
  const exact = hits.filter((p) => p.name.toLowerCase() === a.name.trim().toLowerCase());
  const pick = hits.length === 1 ? hits[0] : exact.length === 1 ? exact[0] : null;
  if (!pick) return { found: false, several: true, message: 'More than one player matches. Ask which one they mean (name, country and ranking), then call again with that player\'s atp_id.', candidates: hits.map(line) };
  if (!pick.atpId) return { found: false, message: `${pick.name} is on the list but has no ATP id yet, so there is no points breakdown for them.` };

  const rows = await getBreakdowns(pick.atpId);
  if (rows.length === 0) return { found: false, message: `TennisCuts has no points breakdown stored for ${pick.name} yet.` };
  const asRows: BreakdownRow[] = rows.map((r) => ({ kind: r.kind, list_date: r.listDate, rank: r.rank, points: r.points, events: r.events }));
  const profile = { ...buildProfile(asRows, null, null), player: pick.name };
  return { found: true, subject: `${pick.name}${pick.country ? ` (${pick.country})` : ''}`, atp_id: pick.atpId, ...profileSummary(profile, today) };
}
