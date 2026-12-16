import { pool } from '@/lib/db';
import { ensureAfterAltsSchema } from '@/lib/after-alts-store';
import {
  buildPlayerIndex,
  matchIds,
  type CompactEvent,
  type DirectoryEntry,
  type Kind,
  type PlayerEntry,
} from '@/lib/players';
import type { RankedPlayer } from '@/lib/after-alts';

let ready: Promise<void> | null = null;

/** Tables behind player search and ranking breakdowns. Safe to call on every request. */
export function ensurePlayerSchema(): Promise<void> {
  ready ??= (async () => {
    await ensureAfterAltsSchema();
    // PDF points per row, parallel to players (see ranking-pdf.ts RankStats). Null for weeks stored before this.
    await pool.query('alter table ranking_snapshots add column if not exists stats jsonb');
    // ATP's own id for each ranked player. The weekly PDFs carry no ids, so this comes from atptour.com's ranking pages.
    await pool.query(`
      create table if not exists atp_players (
        kind text not null,               -- 'singles' | 'doubles'
        atp_id text not null,             -- upper case, e.g. S0NN
        slug text not null,               -- 'joshua-sheehy'
        rank int not null,
        list_date date not null,          -- the Rankings Date these ranks are from
        primary key (kind, atp_id)
      )`);
    // What makes up a player's points, week by week (only the last few weeks are kept).
    await pool.query(`
      create table if not exists rank_breakdowns (
        kind text not null,
        atp_id text not null,
        list_date date not null,
        rank int,
        points int,
        events jsonb not null,            -- CompactEvent[] (see players.ts)
        fetched_at timestamptz not null default now(),
        primary key (kind, atp_id, list_date)
      )`);
  })().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

/** Weeks of breakdowns to keep. Older ones are deleted whenever a newer week is stored. */
export const KEEP_BREAKDOWN_WEEKS = 6;

export async function saveDirectory(kind: Kind, listDate: string, entries: DirectoryEntry[]): Promise<number> {
  await ensurePlayerSchema();
  const clean = entries.filter((e) => /^[A-Za-z0-9]{3,6}$/.test(e.id) && e.slug && Number.isInteger(e.rank) && e.rank > 0);
  if (!clean.length) return 0;
  await pool.query(
    `insert into atp_players (kind, atp_id, slug, rank, list_date)
     select $1, upper(id), slug, rank, $2::date
     from jsonb_to_recordset($3::jsonb) as t(id text, slug text, rank int)
     on conflict (kind, atp_id) do update set slug = excluded.slug, rank = excluded.rank, list_date = excluded.list_date`,
    [kind, listDate, JSON.stringify(clean)]
  );
  // Anyone who fell off the list this week must not keep a stale rank.
  await pool.query('delete from atp_players where kind = $1 and list_date < $2::date', [kind, listDate]);
  return clean.length;
}

export type BreakdownItem = { id: string; rank: number | null; points: number | null; events: CompactEvent[] };

export async function saveBreakdowns(kind: Kind, listDate: string, items: BreakdownItem[]): Promise<number> {
  await ensurePlayerSchema();
  const clean = items.filter((i) => /^[A-Za-z0-9]{3,6}$/.test(i.id) && Array.isArray(i.events));
  if (!clean.length) return 0;
  await pool.query(
    `insert into rank_breakdowns (kind, atp_id, list_date, rank, points, events)
     select $1, upper(id), $2::date, rank, points, events
     from jsonb_to_recordset($3::jsonb) as t(id text, rank int, points int, events jsonb)
     on conflict (kind, atp_id, list_date) do update
       set rank = excluded.rank, points = excluded.points, events = excluded.events, fetched_at = now()`,
    [kind, listDate, JSON.stringify(clean)]
  );
  await pool.query(`delete from rank_breakdowns where kind = $1 and list_date < $2::date - ($3::int * 7)`, [kind, listDate, KEEP_BREAKDOWN_WEEKS]);
  return clean.length;
}

type StoredSnapshot = { listDate: string; players: RankedPlayer[]; stats: number[][] | null };

async function latestSnapshot(kind: Kind): Promise<StoredSnapshot | null> {
  const r = await pool.query<{ listDate: string; players: RankedPlayer[]; stats: number[][] | null }>(
    `select to_char(list_date, 'YYYY-MM-DD') as "listDate", players, stats
     from ranking_snapshots where kind = $1 order by list_date desc limit 1`,
    [kind]
  );
  return r.rows[0] ?? null;
}

let cache: { at: number; key: string; index: PlayerEntry[]; listDate: string | null } | null = null;
const CACHE_MS = 10 * 60 * 1000;

/** The searchable list: the newest stored singles and doubles lists, joined to ATP ids. Cached per process. */
export async function getPlayerIndex(): Promise<{ index: PlayerEntry[]; listDate: string | null }> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache;
  await ensurePlayerSchema();
  const [s, d] = await Promise.all([latestSnapshot('singles'), latestSnapshot('doubles')]);
  const key = `${s?.listDate ?? ''}|${d?.listDate ?? ''}`;
  const dir = await pool.query<{ kind: Kind; atp_id: string; slug: string; rank: number; list_date: string }>(
    `select kind, atp_id, slug, rank, to_char(list_date, 'YYYY-MM-DD') as list_date from atp_players`
  );
  const dirFor = (kind: Kind, snap: StoredSnapshot | null): DirectoryEntry[] =>
    // Ids are only usable for the week they were read for.
    dir.rows.filter((r) => r.kind === kind && snap && r.list_date === snap.listDate).map((r) => ({ id: r.atp_id, slug: r.slug, rank: r.rank }));
  const rows = (kind: Kind, snap: StoredSnapshot | null) =>
    snap ? { players: snap.players, stats: snap.stats, ids: matchIds(snap.players, dirFor(kind, snap)) } : null;
  const index = buildPlayerIndex(rows('singles', s), rows('doubles', d));
  cache = { at: Date.now(), key, index, listDate: s?.listDate ?? d?.listDate ?? null };
  return cache;
}

export async function getBreakdowns(atpId: string) {
  await ensurePlayerSchema();
  const r = await pool.query<{ kind: Kind; listDate: string; rank: number | null; points: number | null; events: CompactEvent[]; fetchedAt: string }>(
    `select distinct on (kind) kind, to_char(list_date, 'YYYY-MM-DD') as "listDate", rank, points, events, fetched_at as "fetchedAt"
     from rank_breakdowns where atp_id = upper($1) order by kind, list_date desc`,
    [atpId]
  );
  return r.rows;
}

export async function breakdownStatus() {
  await ensurePlayerSchema();
  const r = await pool.query(
    `select kind, to_char(list_date, 'YYYY-MM-DD') as "listDate", count(*)::int as players, max(fetched_at) as "lastFetched"
     from rank_breakdowns group by kind, list_date order by list_date desc, kind limit 24`
  );
  const d = await pool.query(
    `select kind, to_char(list_date, 'YYYY-MM-DD') as "listDate", count(*)::int as players from atp_players group by kind, list_date order by list_date desc`
  );
  return { breakdowns: r.rows, directory: d.rows };
}
