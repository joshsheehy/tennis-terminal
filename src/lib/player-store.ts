import { pool } from '@/lib/db';
import { ensureAfterAltsSchema } from '@/lib/after-alts-store';
import {
  buildPlayerIndex,
  fillKnownIds,
  matchIds,
  nameKey,
  personKey,
  unchangedIds,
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
  // Rows from earlier weeks are kept: they carry ids into a week whose directory is not uploaded yet.
  resetPlayerIndexCache();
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

async function snapshot(kind: Kind, listDate?: string): Promise<StoredSnapshot | null> {
  const r = await pool.query<StoredSnapshot>(
    `select to_char(list_date, 'YYYY-MM-DD') as "listDate", players, stats
     from ranking_snapshots where kind = $1 and ($2::date is null or list_date = $2::date)
     order by list_date desc limit 1`,
    [kind, listDate ?? null]
  );
  return r.rows[0] ?? null;
}

type DirectoryRow = { kind: Kind; atp_id: string; slug: string; rank: number; list_date: string };

/** The newest list of one kind with an ATP id on every row that can be tied to one. */
async function withIds(kind: Kind, rows: DirectoryRow[]) {
  const latest = await snapshot(kind);
  if (!latest) return null;
  const mine = rows.filter((r) => r.kind === kind);
  const entries = (date: string): DirectoryEntry[] => mine.filter((r) => r.list_date === date).map((r) => ({ id: r.atp_id, slug: r.slug, rank: r.rank }));
  // People matched in the newest earlier directory: it covers a week whose own directory is not uploaded yet.
  const known = new Map<string, string>();
  const date = [...new Set(mine.map((r) => r.list_date))].filter((d) => d < latest.listDate).sort().pop();
  const old = date ? await snapshot(kind, date) : null;
  if (date && old) {
    // Once this week's directory is in, the older rows are only dropouts: too partial for the looser match.
    const dir = entries(date);
    matchIds(old.players, dir, dir.length < old.players.length * 0.95).forEach((id, i) => {
      if (!id) return;
      const [, surname, first, country] = old.players[i];
      known.set(personKey(surname, first, country), id);
    });
  }
  const ids = fillKnownIds(latest.players, matchIds(latest.players, entries(latest.listDate)), known);
  return { ...latest, ids };
}

const directoryRows = async () =>
  (await pool.query<DirectoryRow>(`select kind, atp_id, slug, rank, to_char(list_date, 'YYYY-MM-DD') as list_date from atp_players`)).rows;

let cache: { at: number; index: PlayerEntry[]; listDate: string | null } | null = null;
const CACHE_MS = 10 * 60 * 1000;

/** Call after anything the index is built from changes. */
export function resetPlayerIndexCache(): void {
  cache = null;
}

/** The searchable list: the newest stored singles and doubles lists, joined to ATP ids. Cached per process. */
export async function getPlayerIndex(): Promise<{ index: PlayerEntry[]; listDate: string | null }> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache;
  await ensurePlayerSchema();
  const rows = await directoryRows();
  const [s, d] = await Promise.all([withIds('singles', rows), withIds('doubles', rows)]);
  cache = { at: Date.now(), index: buildPlayerIndex(s, d), listDate: s?.listDate ?? d?.listDate ?? null };
  return cache;
}

/** Results held by someone whose numbers did not move are copied to the new week instead of re-fetched. */
export async function carryBreakdowns(kind: Kind, listDate: string, players: Array<{ id: string; rank: number | null }>): Promise<number> {
  await ensurePlayerSchema();
  const clean = players.filter((p) => /^[A-Za-z0-9]{3,6}$/.test(p.id));
  if (!clean.length) return 0;
  const r = await pool.query(
    `insert into rank_breakdowns (kind, atp_id, list_date, rank, points, events, fetched_at)
     select distinct on (b.atp_id) b.kind, b.atp_id, $2::date, t.rank, b.points, b.events, b.fetched_at
     from jsonb_to_recordset($3::jsonb) as t(id text, rank int)
     join rank_breakdowns b on b.kind = $1 and b.atp_id = upper(t.id) and b.list_date < $2::date
     order by b.atp_id, b.list_date desc
     on conflict (kind, atp_id, list_date) do nothing`,
    [kind, listDate, JSON.stringify(clean)]
  );
  return r.rowCount ?? 0;
}

/**
 * What the weekly pull has to do: the list it is for, whether it is already stored, who can be skipped, and a
 * sample of names and ranks so the pull can check ATP is showing the same week. The first list of a month is
 * fetched in full, which catches the rare change that leaves every number the same.
 */
export async function pullPlan() {
  await ensurePlayerSchema();
  const rows = await directoryRows();
  const out = {
    listDate: null as string | null,
    done: true,
    unchanged: { singles: [] as string[], doubles: [] as string[] },
    sample: { singles: [] as Array<[string, number]>, doubles: [] as Array<[string, number]> },
  };
  for (const kind of ['singles', 'doubles'] as Kind[]) {
    const current = await withIds(kind, rows);
    if (!current) {
      out.done = false;
      continue;
    }
    out.listDate = out.listDate && out.listDate > current.listDate ? out.listDate : current.listDate;
    const have = await pool.query<{ n: number }>('select count(*)::int as n from rank_breakdowns where kind = $1 and list_date = $2', [kind, current.listDate]);
    if (have.rows[0].n < current.players.length * 0.95) out.done = false;
    const step = Math.max(1, Math.floor(current.players.length / 60));
    out.sample[kind] = current.players.filter((_, i) => i % step === 0).map(([rank, surname, first]) => [nameKey(`${first} ${surname}`), rank]);

    if (Number(current.listDate.slice(8)) <= 7) continue; // first list of the month: fetch everyone
    // Only last week's results can be reused: over a longer gap the missed week's drops are invisible.
    const lastWeek = new Date(Date.parse(`${current.listDate}T00:00:00Z`) - 7 * 864e5).toISOString().slice(0, 10);
    const before = await snapshot(kind, lastWeek);
    if (!before) continue;
    const stored = await pool.query<{ atp_id: string }>('select atp_id from rank_breakdowns where kind = $1 and list_date = $2', [kind, before.listDate]);
    const held = new Set(stored.rows.map((r) => r.atp_id));
    out.unchanged[kind] = unchangedIds(kind, before, current).filter((id) => held.has(id));
  }
  return out;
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
