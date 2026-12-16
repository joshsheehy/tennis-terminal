// Production keeps the assistant's daily token totals in the database: the container's disk is wiped on every
// deploy, which would otherwise reset the spending cap. Locally (read-only database) the file in access.ts is used.

import { pool } from '../db';
import { setTokenDays } from './access';

const inDatabase = () => (process.env.ASK_USAGE_STORE ?? (process.env.NODE_ENV === 'production' ? 'db' : 'file')) === 'db';

let ready: Promise<unknown> | null = null;
const ensureTable = () => {
  ready ??= pool
    .query('create table if not exists ask_usage (day date primary key, tokens bigint not null default 0)')
    .catch((error) => {
      ready = null;
      throw error;
    });
  return ready;
};

/** Bring this month's stored totals into memory before the limit is checked. */
export async function hydrateUsage(): Promise<void> {
  if (!inDatabase()) return;
  await ensureTable();
  const month = `${new Date().toISOString().slice(0, 7)}-01`;
  const result = await pool.query<{ day: string; tokens: string }>('select day::text as day, tokens from ask_usage where day >= $1::date', [month]);
  setTokenDays(Object.fromEntries(result.rows.map((r) => [r.day, Number(r.tokens)])));
}

export async function persistUsage(tokens: number): Promise<void> {
  if (!inDatabase() || tokens <= 0) return;
  await ensureTable();
  await pool.query(
    'insert into ask_usage (day, tokens) values ($1::date, $2) on conflict (day) do update set tokens = ask_usage.tokens + excluded.tokens',
    [new Date().toISOString().slice(0, 10), Math.round(tokens)]
  );
}
