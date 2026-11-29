import { pool } from './db';
import { ensureExpenseTables, withShown, weekDaySql } from './expenses';
import type { PrizeResult, ShownResult } from './expenses-core';
import { parsePrizeTable, type PrizeEvent, type PrizeTable } from './prize-table';

// How a player finished and what it paid: one row per account, tournament and
// event. The amount is the player's own (half the team's for doubles), taken
// from the tournament's detail sheet or typed in. Private, like expenses; the
// table is created by ensureExpenseTables().

type Row = {
  edition_id: string;
  event: PrizeEvent;
  round: string | null;
  amount_cents: string;
  currency: string;
  day: string;
};

const toResult = (r: Row): PrizeResult & { day: string } => ({
  editionId: r.edition_id,
  event: r.event,
  round: r.round,
  amountCents: Number(r.amount_cents),
  currency: r.currency,
  day: r.day,
});

export async function listResults(userId: string, editionId?: string): Promise<ShownResult[]> {
  await ensureExpenseTables();
  const result = await pool.query<Row>(
    `select x.edition_id, x.event, x.round, x.amount_cents, x.currency, ${weekDaySql('x.updated_at')} as day
       from trip_results x join tournament_editions te on te.id = x.edition_id
      where x.user_id = $1 and ($2::uuid is null or x.edition_id = $2::uuid)
      order by x.event desc`, // singles before doubles
    [userId, editionId ?? null]
  );
  return withShown(userId, result.rows.map(toResult));
}

// False when the tournament doesn't exist.
export async function saveResult(userId: string, r: PrizeResult & { source: 'sheet' | 'manual' }): Promise<boolean> {
  await ensureExpenseTables();
  const result = await pool.query(
    `insert into trip_results (user_id, edition_id, event, round, amount_cents, currency, source)
     select $1, id, $3, $4, $5, $6, $7 from tournament_editions where id = $2::uuid
     on conflict (user_id, edition_id, event) do update
       set round = excluded.round, amount_cents = excluded.amount_cents,
           currency = excluded.currency, source = excluded.source, updated_at = now()`,
    [userId, r.editionId, r.event, r.round, r.amountCents, r.currency, r.source]
  );
  return (result.rowCount ?? 0) > 0;
}

export async function removeResult(userId: string, editionId: string, event: PrizeEvent): Promise<void> {
  await ensureExpenseTables();
  await pool.query(`delete from trip_results where user_id = $1 and edition_id = $2::uuid and event = $3`, [userId, editionId, event]);
}

// The payouts on this tournament's own detail sheet, when we've read one with
// a table we understand. Never another year's: the money changes.
export async function loadPrizeTable(editionId: string): Promise<PrizeTable | null> {
  const present = await pool.query<{ present: boolean }>(
    `select to_regclass('public.detail_sheet_snapshots') is not null as present`
  );
  if (!present.rows[0]?.present) return null;
  const sheets = await pool.query<{ row_text: string }>(
    `select row_text from detail_sheet_snapshots where edition_id = $1::uuid order by fetched_at desc limit 5`,
    [editionId]
  );
  for (const sheet of sheets.rows) {
    const table = parsePrizeTable(sheet.row_text);
    if (table) return table;
  }
  return null;
}
