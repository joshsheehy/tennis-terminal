// The partner finder's database side. Every rule about who sees what lives here or in partners-core.ts.
//
// Privacy: a pair is visible only to its two players. When two pair up, their posts and every other open request
// for that week are simply deleted, so nobody else is told anything.

import type { PoolClient } from 'pg';
import { ensureAccountTables, listSavedEditionIds, type User } from './accounts';
import { getScheduleForYear, pool, withTransaction } from './db';
import { getPlayerIndex } from './player-store';
import { bestRank, matchesKey, nameKey, type PlayerEntry } from './players';
import { isAvailableSeason } from './seasons';
import { hasTourEvent, openWeeks, playerCards, tagsFor, teamRank, type DoublesHistory, type ListedPlayer, type PlayerCard, type Side, type Tag, type Week } from './partners-core';
import { afterAltsRank } from './trend-cut';
import type { CutoffSnapshot } from './types';

let ensured: Promise<void> | null = null;

export function ensurePartnerTables(): Promise<void> {
  ensured ??= (async () => {
    await ensureAccountTables();
    const user = 'uuid not null references users(id) on delete cascade';
    const tables = [
      `partner_profiles (user_id uuid primary key references users(id) on delete cascade, player_key text not null,
        name_key text not null unique, name text not null, country text not null, created_at timestamptz not null default now())`,
      `partner_posts (user_id ${user}, week date not null, edition_ids uuid[] not null,
        side text not null default 'either' check (side in ('deuce', 'ad', 'either')),
        created_at timestamptz not null default now(), primary key (user_id, week))`,
      `partner_requests (id uuid primary key default gen_random_uuid(), from_user ${user}, to_user ${user}, week date not null,
        status text not null default 'pending' check (status in ('pending', 'declined')),
        created_at timestamptz not null default now(), unique (from_user, to_user, week))`,
      `partner_pairs (week date not null, user_id ${user}, partner_id ${user}, edition_ids uuid[] not null,
        created_at timestamptz not null default now(), primary key (week, user_id))`,
      `partner_blocks (blocker ${user}, blocked ${user}, primary key (blocker, blocked))`,
      `partner_reports (id uuid primary key default gen_random_uuid(), reporter ${user}, reported ${user},
        reason text not null check (reason in ('not_them', 'abuse')), created_at timestamptz not null default now(),
        unique (reporter, reported, reason))`,
      `partner_bans (user_id uuid primary key references users(id) on delete cascade, created_at timestamptz not null default now())`,
      `partner_actions (user_id ${user}, kind text not null, created_at timestamptz not null default now())`,
    ];
    for (const t of tables) await pool.query(`create table if not exists ${t}`);
    await pool.query('create index if not exists partner_actions_user_idx on partner_actions (user_id, kind, created_at)');
  })().catch((error) => {
    ensured = null;
    throw error;
  });
  return ensured;
}

/** A refusal the player should read. */
export class PartnerError extends Error {
  constructor(message: string, readonly code?: 'taken') {
    super(message);
  }
}

/** The operator: may remove any player. */
export function isPartnerAdmin(email: string | null | undefined): boolean {
  return Boolean(email) && adminEmails().includes((email as string).trim().toLowerCase());
}
export function adminEmails(): string[] {
  const list = (value?: string) => (value ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  const own = list(process.env.PARTNER_ADMIN_EMAILS);
  if (own.length) return own;
  // The assistant's allow-list stands in only while it names exactly one account: the owner's.
  const ask = list(process.env.ASK_ALLOWED_EMAILS);
  return ask.length === 1 ? ask : [];
}

// ---------- reading ----------

type Profile = { userId: string; playerKey: string; name: string; country: string };

async function profiles(userIds: string[]): Promise<Map<string, Profile>> {
  const r = await pool.query<Profile>(
    `select user_id as "userId", player_key as "playerKey", name, country from partner_profiles where user_id = any($1::uuid[])`,
    [userIds]
  );
  return new Map(r.rows.map((p) => [p.userId, p]));
}

/** Rankings are read from this week's list every time, never stored with the profile. */
async function ranker(): Promise<(p: Profile) => number | null> {
  const { index } = await getPlayerIndex();
  const byKey = new Map<string, PlayerEntry>();
  for (const p of index) byKey.set(p.key, p);
  return (p) => {
    const entry = byKey.get(p.playerKey) ?? index.find((e) => matchesKey(e, p.playerKey));
    return entry ? (bestRank(entry)?.rank ?? null) : null;
  };
}

// The same reader /cuts uses, so level corrections and duplicate editions are handled the same way.
export async function currentWeeks(now = new Date()): Promise<Week[]> {
  const year = now.getUTCFullYear();
  const rows = await Promise.all([year, year + 1].filter(isAvailableSeason).map((y) => getScheduleForYear(y)));
  return openWeeks(rows.flat(), now);
}

async function doublesHistory(slugs: string[]): Promise<Map<string, DoublesHistory>> {
  const out = new Map<string, DoublesHistory>();
  if (!slugs.length) return out;
  const r = await pool.query<{ slug: string; year: number } & CutoffSnapshot>(
    `select t.slug, te.year, cs.*
       from cutoff_snapshots cs
       join tournament_editions te on te.id = cs.tournament_edition_id
       join tournaments t on t.id = te.tournament_id
      where t.slug = any($1::text[]) and te.status = 'held' and cs.event_type = 'doubles' and cs.draw_type in ('main', 'qualifying')`,
    [slugs]
  );
  for (const row of r.rows) {
    // The number entry verdicts use everywhere (advance entry, else last alternate, else direct). Alternates who
    // got in later are shown beside it, never counted.
    const cut = row.challenger_doubles_advanced_cut_rank ?? row.last_alternate_rank ?? row.last_direct_acceptance_rank;
    if (cut == null) continue;
    const seasons = out.get(row.slug) ?? {};
    const season = (seasons[row.year] ??= {});
    const alts = row.challenger_doubles_advanced_cut_rank == null ? (afterAltsRank(row) ?? undefined) : undefined;
    if (row.draw_type === 'qualifying') Object.assign(season, { qualifying: cut, qualifyingAlts: alts });
    else Object.assign(season, { doubles: cut, doublesAlts: alts });
    out.set(row.slug, seasons);
  }
  return out;
}

export type Board = {
  signedIn: boolean;
  me: { name: string; rank: number | null } | null;
  weeks: Array<{ week: string; looking: number; mine: 'posted' | 'paired' | null; asking: number }>;
  week: string | null;
  events: Week['events'];
  myPost: { eventIds: string[]; side: Side } | null;
  savedEventIds: string[];
  requests: Array<{ id: string; userId: string; name: string; rank: number | null; team: number | null; tags: Tag[] }>;
  pair: { userId: string; name: string; rank: number | null; team: number | null; tags: Tag[]; eventIds: string[] } | null;
  players: PlayerCard[];
  admin: Array<{ userId: string; name: string; email: string; reports: number; notThem: number }> | null;
};

/** Everything one viewer may see. `wanted` is the week to open; default the first. */
export async function getBoard(user: User | null, wanted: string | null, now = new Date()): Promise<Board> {
  await ensurePartnerTables();
  const weeks = await currentWeeks(now);
  const me = user ? ((await profiles([user.id])).get(user.id) ?? null) : null;
  const uid = me?.userId ?? null;
  const rankOf = await ranker();
  const myRank = me ? rankOf(me) : null;

  // My pairs stay on screen until the week is over, even after entry has closed.
  const pairs = uid
    ? (await pool.query<{ week: string; partnerId: string; eventIds: string[] }>(
        `select to_char(week, 'YYYY-MM-DD') as week, partner_id as "partnerId", edition_ids::text[] as "eventIds"
           from partner_pairs where user_id = $1 and week + 7 > $2::date`,
        [uid, now.toISOString().slice(0, 10)]
      )).rows
    : [];
  const allWeeks = [...new Set([...pairs.map((p) => p.week), ...weeks.map((w) => w.week)])].sort();
  const waiting = new Map<string, number>();
  if (uid) {
    const r = await pool.query<{ week: string; n: number }>(
      `select to_char(week, 'YYYY-MM-DD') as week, count(*)::int as n from partner_requests
        where to_user = $1 and status = 'pending' group by week`,
      [uid]
    );
    for (const row of r.rows) if (weeks.some((w) => w.week === row.week)) waiting.set(row.week, row.n);
  }

  // Posts anyone here may see: not removed accounts, not blocked in either direction.
  const posts = (await pool.query<{ userId: string; week: string; eventIds: string[]; side: Side }>(
    `select p.user_id as "userId", to_char(p.week, 'YYYY-MM-DD') as week, p.edition_ids::text[] as "eventIds", p.side
       from partner_posts p
      where p.week = any($1::date[])
        and not exists (select 1 from partner_blocks b
                         where (b.blocker = $2::uuid and b.blocked = p.user_id) or (b.blocked = $2::uuid and b.blocker = p.user_id))`,
    [allWeeks, uid]
  )).rows;
  const stillOpen = (p: { week: string; eventIds: string[] }) =>
    Boolean(weeks.find((w) => w.week === p.week)?.events.some((e) => p.eventIds.includes(e.id)));

  // Open where something is waiting: a request, my own week, someone looking, else the next tour week.
  const first =
    allWeeks.find((w) => waiting.has(w)) ??
    allWeeks.find((w) => pairs.some((p) => p.week === w) || posts.some((p) => p.week === w && p.userId === uid && stillOpen(p))) ??
    allWeeks.find((w) => posts.some((p) => p.week === w && stillOpen(p))) ??
    weeks.find(hasTourEvent)?.week ??
    allWeeks[0] ??
    null;
  const week = wanted && allWeeks.includes(wanted) ? wanted : first;
  const events = weeks.find((w) => w.week === week)?.events ?? [];

  const requests = uid && week
    ? (await pool.query<{ id: string; from: string; to: string; status: string }>(
        `select id, from_user as "from", to_user as "to", status from partner_requests
          where week = $2::date and (from_user = $1 or to_user = $1)
            and not exists (select 1 from partner_blocks b
                             where (b.blocker = from_user and b.blocked = to_user) or (b.blocker = to_user and b.blocked = from_user))`,
        [uid, week]
      )).rows
    : [];

  const here = posts.filter((p) => p.week === week && stillOpen(p));
  const pairRow = pairs.find((p) => p.week === week) ?? null;
  const incoming = requests.filter((r) => r.to === uid && r.status === 'pending');
  const people = await profiles([...here.map((p) => p.userId), ...incoming.map((r) => r.from), ...(pairRow ? [pairRow.partnerId] : [])]);
  const year = week ? Number(week.slice(0, 4)) : now.getUTCFullYear();

  const history = await doublesHistory([...new Set(events.map((e) => e.slug))]);
  const tagsWith = (rank: number | null, eventIds: string[]) =>
    tagsFor(events.filter((e) => eventIds.includes(e.id)), history, teamRank(myRank, rank), year);

  const myPost = here.find((p) => p.userId === uid) ?? null;
  const listed: ListedPlayer[] = here.flatMap((p) => {
    const who = people.get(p.userId);
    return who ? [{ userId: p.userId, name: who.name, rank: rankOf(who), side: p.side, eventIds: p.eventIds }] : [];
  });

  return {
    signedIn: Boolean(user),
    me: me ? { name: me.name, rank: myRank } : null,
    weeks: allWeeks.map((w) => ({
      week: w,
      looking: posts.filter((p) => p.week === w && p.userId !== uid && stillOpen(p)).length,
      mine: pairs.some((p) => p.week === w) ? 'paired' : posts.some((p) => p.week === w && p.userId === uid && stillOpen(p)) ? 'posted' : null,
      asking: waiting.get(w) ?? 0,
    })),
    week,
    events,
    myPost: myPost ? { eventIds: myPost.eventIds, side: myPost.side } : null,
    savedEventIds: user ? (await listSavedEditionIds(user.id)).filter((id) => events.some((e) => e.id === id)) : [],
    requests: pairRow ? [] : incoming.flatMap((r) => {
      const who = people.get(r.from);
      if (!who) return [];
      const rank = rankOf(who);
      const tags = tagsWith(rank, myPost?.eventIds ?? events.map((e) => e.id));
      return [{ id: r.id, userId: r.from, name: who.name, rank, team: teamRank(myRank, rank), tags }];
    }),
    pair: pairRow && people.get(pairRow.partnerId)
      ? (() => {
          const who = people.get(pairRow.partnerId)!;
          const rank = rankOf(who);
          return {
            userId: who.userId,
            name: who.name,
            rank,
            team: teamRank(myRank, rank),
            tags: tagsWith(rank, pairRow.eventIds),
            eventIds: pairRow.eventIds,
          };
        })()
      : null,
    players: pairRow
      ? []
      : playerCards({
          posts: listed,
          events,
          history,
          viewer: uid ? { userId: uid, rank: myRank } : null,
          askedByMe: new Set(requests.filter((r) => r.from === uid).map((r) => r.to)),
          askedMe: new Set(incoming.map((r) => r.from)),
          year,
        }),
    admin: user && isPartnerAdmin(user.email) ? await adminList() : null,
  };
}

/** Requests I can still answer, for the badge on the button. Weeks whose entry has closed do not count. */
export async function pendingCount(userId: string, now = new Date()): Promise<number> {
  await ensurePartnerTables();
  const r = await pool.query<{ week: string; n: number }>(
    `select to_char(week, 'YYYY-MM-DD') as week, count(*)::int as n from partner_requests
      where to_user = $1 and status = 'pending' group by week`,
    [userId]
  );
  if (!r.rows.length) return 0;
  const open = new Set((await currentWeeks(now)).map((w) => w.week));
  return r.rows.reduce((sum, row) => sum + (open.has(row.week) ? row.n : 0), 0);
}

// ---------- writing ----------

const LIMITS = {
  claim: { max: 6, days: 30 },
  post: { max: 20, days: 1 },
  ask: { max: 30, days: 1 },
  report: { max: 10, days: 1 },
} satisfies Record<string, { max: number; days: number }>;

async function spend(userId: string, kind: keyof typeof LIMITS) {
  const { max, days } = LIMITS[kind];
  const r = await pool.query<{ n: number }>(
    `select count(*)::int as n from partner_actions where user_id = $1 and kind = $2 and created_at > now() - make_interval(days => $3)`,
    [userId, kind, days]
  );
  if (r.rows[0].n >= max) throw new PartnerError('You have done that too many times. Try again later.');
  await pool.query('insert into partner_actions (user_id, kind) values ($1, $2)', [userId, kind]);
}

async function requireProfile(userId: string): Promise<Profile> {
  const p = (await profiles([userId])).get(userId);
  if (!p) throw new PartnerError('Find your name first.');
  return p;
}

async function openWeek(week: string): Promise<Week> {
  const found = (await currentWeeks()).find((w) => w.week === week);
  if (!found) throw new PartnerError('Doubles entry for that week has closed.');
  return found;
}

async function isPaired(userId: string, week: string): Promise<boolean> {
  const r = await pool.query('select 1 from partner_pairs where user_id = $1 and week = $2::date', [userId, week]);
  return r.rows.length > 0;
}

const nameKeyOf = (name: string, country: string) => `${nameKey(name)}|${country}`;

async function findPlayer(key: string): Promise<PlayerEntry> {
  const { index } = await getPlayerIndex();
  const player = index.find((p) => matchesKey(p, key));
  if (!player || !bestRank(player)) throw new PartnerError('That player is not on the ranking list.');
  return player;
}

/**
 * Sign up as a player, or swap to the right one after picking wrong. A swap takes down what was posted under the old
 * name; returns the partners whose pairing that ends.
 */
export async function claimPlayer(userId: string, key: string): Promise<Cancelled[]> {
  await ensurePartnerTables();
  if ((await pool.query('select 1 from partner_bans where user_id = $1', [userId])).rows.length) {
    throw new PartnerError('This account cannot use partner search. Contact josh@tenniscuts.com.');
  }
  const player = await findPlayer(key);
  const nameId = nameKeyOf(player.name, player.country);
  const holder = (await pool.query<{ userId: string }>('select user_id as "userId" from partner_profiles where name_key = $1', [nameId])).rows[0];
  if (holder?.userId === userId) return [];
  const taken = new PartnerError('Someone has already signed up as that player.', 'taken');
  if (holder) throw taken;
  // Taking back a name held before does not count against the limit.
  const held = `held:${nameId}`;
  const before = (await pool.query('select 1 from partner_actions where user_id = $1 and kind = $2 limit 1', [userId, held])).rows.length > 0;
  if (!before) await spend(userId, 'claim');
  try {
    return await withTransaction(async (client) => {
      const ended = await wipe(client, userId);
      await client.query(`insert into partner_profiles (user_id, player_key, name_key, name, country) values ($1, $2, $3, $4, $5)`, [
        userId,
        player.key,
        nameId,
        player.name,
        player.country,
      ]);
      if (!before) await client.query('insert into partner_actions (user_id, kind) values ($1, $2)', [userId, held]);
      return ended;
    });
  } catch (error) {
    if ((error as { code?: string }).code === '23505') throw taken;
    throw error;
  }
}

export type Cancelled = { notify: string; from: string; week: string };

/** Removes everything under this account's name; returns the partners whose pairing that ends. */
async function wipe(client: PoolClient, userId: string): Promise<Cancelled[]> {
  const me = await client.query<{ name: string }>('select name from partner_profiles where user_id = $1', [userId]);
  await client.query('delete from partner_posts where user_id = $1', [userId]);
  await client.query('delete from partner_requests where from_user = $1 or to_user = $1', [userId]);
  const ended = await client.query<{ userId: string; week: string }>(
    `delete from partner_pairs where user_id = $1 or partner_id = $1
     returning user_id as "userId", to_char(week, 'YYYY-MM-DD') as week`,
    [userId]
  );
  await client.query('delete from partner_profiles where user_id = $1', [userId]);
  const from = me.rows[0]?.name ?? 'Your partner';
  return ended.rows.filter((r) => r.userId !== userId).map((r) => ({ notify: r.userId, from, week: r.week }));
}

export async function releaseClaim(userId: string): Promise<Cancelled[]> {
  await ensurePartnerTables();
  return withTransaction((client) => wipe(client, userId));
}

/** Operator only. Frees the name and stops that account claiming again. */
export async function removePlayer(userId: string): Promise<Cancelled[]> {
  await ensurePartnerTables();
  return withTransaction(async (client) => {
    const ended = await wipe(client, userId);
    await client.query('delete from partner_reports where reported = $1', [userId]);
    await client.query('insert into partner_bans (user_id) values ($1) on conflict do nothing', [userId]);
    return ended;
  });
}

export async function createPost(userId: string, week: string, eventIds: string[], side: Side): Promise<void> {
  await ensurePartnerTables();
  await requireProfile(userId);
  const open = await openWeek(week);
  const ids = [...new Set(eventIds)].filter((id) => open.events.some((e) => e.id === id));
  if (!ids.length) throw new PartnerError('Pick at least one city.');
  if (await isPaired(userId, week)) throw new PartnerError('You already have a partner that week.');
  await spend(userId, 'post');
  await pool.query(
    `insert into partner_posts (user_id, week, edition_ids, side) values ($1, $2::date, $3::uuid[], $4)
     on conflict (user_id, week) do update set edition_ids = excluded.edition_ids, side = excluded.side`,
    [userId, week, ids, side]
  );
}

export async function removePost(userId: string, week: string): Promise<void> {
  await ensurePartnerTables();
  await withTransaction(async (client) => {
    await client.query('delete from partner_posts where user_id = $1 and week = $2::date', [userId, week]);
    await client.query('delete from partner_requests where to_user = $1 and week = $2::date', [userId, week]);
  });
}

/** Returns who to tell, if the request is new. */
export async function ask(userId: string, week: string, targetId: string): Promise<{ notify: string; from: string } | null> {
  await ensurePartnerTables();
  const me = await requireProfile(userId);
  const open = await openWeek(week);
  if (targetId === userId) throw new PartnerError('That is you.');
  if (await isPaired(userId, week)) throw new PartnerError('You already have a partner that week.');
  const post = await pool.query<{ eventIds: string[] }>(
    `select edition_ids::text[] as "eventIds" from partner_posts p where user_id = $1 and week = $2::date
       and not exists (select 1 from partner_blocks b
                        where (b.blocker = $1 and b.blocked = $3) or (b.blocker = $3 and b.blocked = $1))`,
    [targetId, week, userId]
  );
  if (!post.rows[0]?.eventIds.some((id) => open.events.some((e) => e.id === id))) {
    throw new PartnerError('That player is no longer looking.');
  }
  await spend(userId, 'ask');
  const r = await pool.query(
    `insert into partner_requests (from_user, to_user, week) values ($1, $2, $3::date) on conflict do nothing`,
    [userId, targetId, week]
  );
  return r.rowCount ? { notify: targetId, from: me.name } : null;
}

export async function cancelAsk(userId: string, week: string, targetId: string): Promise<void> {
  await ensurePartnerTables();
  await pool.query(
    `delete from partner_requests where from_user = $1 and to_user = $2 and week = $3::date and status = 'pending'`,
    [userId, targetId, week]
  );
}

/** Quiet: the player who asked is not told. */
export async function decline(userId: string, requestId: string): Promise<void> {
  await ensurePartnerTables();
  await pool.query(`update partner_requests set status = 'declined' where id = $1 and to_user = $2`, [requestId, userId]);
}

export async function accept(userId: string, requestId: string): Promise<{ notify: string; from: string; week: string }> {
  await ensurePartnerTables();
  const me = await requireProfile(userId);
  const gone = new PartnerError('That player is no longer available.');
  try {
    return await withTransaction(async (client) => {
      const found = await client.query<{ from: string; week: string }>(
        `select from_user as "from", to_char(week, 'YYYY-MM-DD') as week from partner_requests
          where id = $1 and to_user = $2 and status = 'pending' for update`,
        [requestId, userId]
      );
      const request = found.rows[0];
      if (!request) throw gone;
      const open = await openWeek(request.week);
      const post = await client.query<{ eventIds: string[] }>(
        `select edition_ids::text[] as "eventIds" from partner_posts where user_id = $1 and week = $2::date`,
        [userId, request.week]
      );
      const eventIds = (post.rows[0]?.eventIds ?? []).filter((id) => open.events.some((e) => e.id === id));
      if (!eventIds.length) throw new PartnerError('Post your week again first.');
      // The primary key (week, user_id) is what stops either player ending up with two partners.
      await client.query(
        `insert into partner_pairs (week, user_id, partner_id, edition_ids)
         values ($1::date, $2, $3, $4::uuid[]), ($1::date, $3, $2, $4::uuid[])`,
        [request.week, userId, request.from, eventIds]
      );
      const both = [userId, request.from];
      await client.query('delete from partner_posts where week = $1::date and user_id = any($2::uuid[])', [request.week, both]);
      await client.query(
        'delete from partner_requests where week = $1::date and (from_user = any($2::uuid[]) or to_user = any($2::uuid[]))',
        [request.week, both]
      );
      return { notify: request.from, from: me.name, week: request.week };
    });
  } catch (error) {
    if ((error as { code?: string }).code === '23505') throw gone;
    throw error;
  }
}

export async function unpair(userId: string, week: string): Promise<{ notify: string; from: string; week: string } | null> {
  await ensurePartnerTables();
  const me = await requireProfile(userId);
  const r = await pool.query<{ partnerId: string }>(
    `delete from partner_pairs where week = $1::date and (user_id = $2 or partner_id = $2) returning partner_id as "partnerId"`,
    [week, userId]
  );
  const other = r.rows.map((x) => x.partnerId).find((id) => id !== userId);
  return other ? { notify: other, from: me.name, week } : null;
}

/** Blocking also ends any pairing between the two; returns those weeks so the other player hears it was cancelled. */
export async function block(userId: string, targetId: string): Promise<{ from: string; weeks: string[] } | null> {
  await ensurePartnerTables();
  if (targetId === userId) return null;
  return withTransaction(async (client) => {
    await client.query('insert into partner_blocks (blocker, blocked) values ($1, $2) on conflict do nothing', [userId, targetId]);
    await client.query(
      'delete from partner_requests where (from_user = $1 and to_user = $2) or (from_user = $2 and to_user = $1)',
      [userId, targetId]
    );
    const ended = await client.query<{ week: string }>(
      `delete from partner_pairs where (user_id = $1 and partner_id = $2) or (user_id = $2 and partner_id = $1)
       returning to_char(week, 'YYYY-MM-DD') as week`,
      [userId, targetId]
    );
    const weeks = [...new Set(ended.rows.map((r) => r.week))];
    const me = await client.query<{ name: string }>('select name from partner_profiles where user_id = $1', [userId]);
    return weeks.length && me.rows[0] ? { from: me.rows[0].name, weeks } : null;
  });
}

/** Report a listed player by account, or whoever holds a name by player key. Returns what to tell the operator. */
export async function report(
  userId: string,
  target: { userId?: string; playerKey?: string },
  reason: 'not_them' | 'abuse'
): Promise<{ name: string } | null> {
  await ensurePartnerTables();
  let reported = target.userId;
  if (!reported && target.playerKey) {
    const player = await findPlayer(target.playerKey);
    const r = await pool.query<{ userId: string }>('select user_id as "userId" from partner_profiles where name_key = $1', [
      nameKeyOf(player.name, player.country),
    ]);
    reported = r.rows[0]?.userId;
  }
  if (!reported || reported === userId) return null;
  const who = (await profiles([reported])).get(reported);
  if (!who) return null;
  await spend(userId, 'report');
  const r = await pool.query('insert into partner_reports (reporter, reported, reason) values ($1, $2, $3) on conflict do nothing', [
    userId,
    reported,
    reason,
  ]);
  return r.rowCount ? { name: who.name } : null;
}

/** Operator view: everyone signed up, most reported first. */
export async function adminList(): Promise<NonNullable<Board['admin']>> {
  await ensurePartnerTables();
  const r = await pool.query<NonNullable<Board['admin']>[number]>(
    `select p.user_id as "userId", p.name, u.email,
            count(r.id)::int as reports, count(r.id) filter (where r.reason = 'not_them')::int as "notThem"
       from partner_profiles p
       join users u on u.id = p.user_id
       left join partner_reports r on r.reported = p.user_id
      group by p.user_id, p.name, u.email, p.created_at
      order by count(r.id) desc, p.created_at desc
      limit 500`
  );
  return r.rows;
}
