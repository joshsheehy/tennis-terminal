import type { PoolClient } from 'pg';

// saved_tournaments rows reference an edition and cascade-delete with it. The
// dedupe/merge tools delete the losing edition of a duplicate pair, so without
// this every merge would silently drop it from people's saved schedules. Call
// it inside the merge transaction, before the losing edition is deleted —
// the same moment cutoff_snapshots are copied across.

type Queryable = Pick<PoolClient, 'query'>;

export async function savedTournamentsTableExists(client: Queryable): Promise<boolean> {
  const result = await client.query<{ present: boolean }>(
    `select to_regclass('public.saved_tournaments') is not null as present`
  );
  return Boolean(result.rows[0]?.present);
}

// Players' trip expenses hang off the edition the same way, so they move too.
async function repointExpenses(client: Queryable, fromEditionId: string, toEditionId: string): Promise<void> {
  const result = await client.query<{ present: boolean }>(
    `select to_regclass('public.trip_expenses') is not null as present`
  );
  if (!result.rows[0]?.present) return;
  await client.query(`update trip_expenses set edition_id = $2::uuid where edition_id = $1::uuid`, [
    fromEditionId,
    toEditionId,
  ]);
}

// Results too. Where someone has the same event on both, the survivor's stays.
async function repointResults(client: Queryable, fromEditionId: string, toEditionId: string): Promise<void> {
  const result = await client.query<{ present: boolean }>(
    `select to_regclass('public.trip_results') is not null as present`
  );
  if (!result.rows[0]?.present) return;
  await client.query(
    `insert into trip_results (user_id, edition_id, event, round, amount_cents, currency, source, updated_at)
     select user_id, $2::uuid, event, round, amount_cents, currency, source, updated_at
       from trip_results where edition_id = $1::uuid
     on conflict (user_id, edition_id, event) do nothing`,
    [fromEditionId, toEditionId]
  );
}

// Partner posts and pairs list the tournaments by id.
async function repointPartners(client: Queryable, fromEditionId: string, toEditionId: string): Promise<void> {
  for (const table of ['partner_posts', 'partner_pairs']) {
    const result = await client.query<{ present: boolean }>(`select to_regclass('public.${table}') is not null as present`);
    if (!result.rows[0]?.present) continue;
    await client.query(
      `update ${table} set edition_ids = array_replace(edition_ids, $1::uuid, $2::uuid) where $1::uuid = any(edition_ids)`,
      [fromEditionId, toEditionId]
    );
  }
}

// Move saves (and expenses and results) from `fromEditionId` onto `toEditionId`. Someone
// who had saved both keeps a single save. No-op for tables not created yet.
export async function repointSavedTournaments(
  client: Queryable,
  fromEditionId: string,
  toEditionId: string
): Promise<void> {
  if (fromEditionId === toEditionId) return;
  await repointExpenses(client, fromEditionId, toEditionId);
  await repointResults(client, fromEditionId, toEditionId);
  await repointPartners(client, fromEditionId, toEditionId);
  if (!(await savedTournamentsTableExists(client))) return;
  await client.query(
    `insert into saved_tournaments (user_id, edition_id, created_at)
     select user_id, $2::uuid, created_at from saved_tournaments where edition_id = $1::uuid
     on conflict (user_id, edition_id) do nothing`,
    [fromEditionId, toEditionId]
  );
}
