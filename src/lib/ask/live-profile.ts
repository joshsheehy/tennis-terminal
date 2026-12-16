// Builds the player's points book from the weekly ranking pull (rank_breakdowns, see player-store.ts), so it is
// always the latest list and no personal file has to be deployed. Off unless ASK_PLAYER_ATP_ID is set.

import { pool } from '../db';
import { expandEvent, type CompactEvent } from '../players';
import { setLiveProfile, type Profile, type TourProfile } from './model';

const TTL_MS = 10 * 60_000;
let loadedAt = 0;

export type BreakdownRow = { kind: string; list_date: string; rank: number | null; points: number | null; events: CompactEvent[] };

const atpId = () => (process.env.ASK_PLAYER_ATP_ID ?? '').trim().toUpperCase();

export function toTourProfile(row: BreakdownRow): TourProfile {
  const events = row.events.map(expandEvent);
  const result = (e: (typeof events)[number]) => ({ date: e.date, event: e.name, round: e.round, points: e.points, drop_date: e.dropDate });
  return {
    rank: row.rank ?? 2500,
    points: row.points ?? 0,
    countable: events.filter((e) => e.counts).map(result),
    non_countable: events.filter((e) => !e.counts).map(result),
  };
}

/** "joshua-sheehy" -> "Joshua Sheehy" */
const nameFromSlug = (slug: string) => slug.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

export function buildProfile(rows: BreakdownRow[], slug: string | null, partnerRank: number | null): Profile {
  const singles = rows.find((r) => r.kind === 'singles');
  const doubles = rows.find((r) => r.kind === 'doubles');
  const latest = singles ?? doubles;
  if (!latest) throw new Error('No ranking breakdown is stored for this player yet. It arrives with the weekly rank pull.');
  const empty: BreakdownRow = { kind: '', list_date: latest.list_date, rank: null, points: 0, events: [] };
  return {
    player: slug ? nameFromSlug(slug) : 'You',
    atp_id: atpId().toLowerCase(),
    fetched: latest.list_date,
    singles: toTourProfile(singles ?? empty),
    doubles: toTourProfile(doubles ?? empty),
    ...(partnerRank ? { partner_doubles_rank: partnerRank } : {}),
  };
}

/** Load (or refresh) the live profile before a tool that needs it. Does nothing when no ATP id is configured. */
export async function primeProfile(now = Date.now()): Promise<void> {
  const id = atpId();
  if (!/^[A-Z0-9]{3,6}$/.test(id) || now - loadedAt < TTL_MS) return;
  const [breakdowns, directory] = await Promise.all([
    pool.query<BreakdownRow>(
      `select distinct on (kind) kind, list_date::text as list_date, rank, points, events
         from rank_breakdowns where atp_id = $1 order by kind, list_date desc`,
      [id]
    ),
    pool.query<{ slug: string }>('select slug from atp_players where atp_id = $1 limit 1', [id]),
  ]);
  const partner = Number(process.env.ASK_PARTNER_RANK);
  setLiveProfile(buildProfile(breakdowns.rows, directory.rows[0]?.slug ?? null, Number.isInteger(partner) && partner > 0 ? partner : null));
  loadedAt = now;
}
