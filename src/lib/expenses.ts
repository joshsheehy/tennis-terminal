import { pool } from './db';
import { ensureAccountTables } from './accounts';
import { AS_PAID, DEFAULT_DISPLAY, showIn, type Expense, type ExpenseCategory, type Shown, type ShownExpense } from './expenses-core';
import { ratesWithin } from './fx';

// A player's private trip expenses, one row per purchase, tied to the
// tournament week it was spent on. Every query is scoped by user_id. Rows
// survive the tournament being un-saved; they go when the account does.
// Created lazily like the other account tables; sql/025_create_trip_expenses.sql
// is the schema of record.

let ensured: Promise<void> | null = null;

export function ensureExpenseTables(): Promise<void> {
  ensured ??= (async () => {
    await ensureAccountTables();
    await pool.query(`
      create table if not exists trip_expenses (
        id uuid primary key default gen_random_uuid(),
        user_id uuid not null references users(id) on delete cascade,
        edition_id uuid not null references tournament_editions(id) on delete cascade,
        category text not null,
        amount_cents bigint not null check (amount_cents > 0),
        currency text not null,
        note text,
        created_at timestamptz not null default now()
      );
    `);
    await pool.query(`create index if not exists trip_expenses_user_idx on trip_expenses (user_id, edition_id);`);
    // Results and prize money (src/lib/trip-results.ts).
    await pool.query(`
      create table if not exists trip_results (
        user_id uuid not null references users(id) on delete cascade,
        edition_id uuid not null references tournament_editions(id) on delete cascade,
        event text not null check (event in ('singles', 'doubles')),
        round text,
        amount_cents bigint not null check (amount_cents >= 0),
        currency text not null,
        source text not null check (source in ('sheet', 'manual')),
        updated_at timestamptz not null default now(),
        primary key (user_id, edition_id, event)
      );
    `);
    // The currency the player wants totals in; null means the default.
    await pool.query(`alter table users add column if not exists expense_currency text;`);
  })().catch((error) => {
    ensured = null;
    throw error;
  });
  return ensured;
}

type Row = {
  id: string;
  edition_id: string;
  category: ExpenseCategory;
  amount_cents: string; // bigint arrives as text
  currency: string;
  note: string | null;
  day: string;
};

const toExpense = (r: Row): Expense & { day: string } => ({
  id: r.id,
  editionId: r.edition_id,
  category: r.category,
  amountCents: Number(r.amount_cents),
  currency: r.currency,
  note: r.note,
  day: r.day,
});

// The day that picks the exchange rate: the tournament week's, however late
// the entry is made (today's until the week arrives). Needs `te` = the
// tournament edition; `logged` stands in for an undated one.
export const weekDaySql = (logged: string) =>
  `to_char(least(coalesce(te.start_date, (${logged} at time zone 'UTC')::date),
                 (now() at time zone 'UTC')::date), 'YYYY-MM-DD')`;

// Needs `x` = the expense row and `te` = its tournament edition.
const COLUMNS = `x.id, x.edition_id, x.category, x.amount_cents, x.currency, x.note, ${weekDaySql('x.created_at')} as day`;

export async function getDisplayCurrency(userId: string): Promise<string> {
  await ensureExpenseTables();
  const result = await pool.query<{ expense_currency: string | null }>(`select expense_currency from users where id = $1`, [userId]);
  return result.rows[0]?.expense_currency ?? DEFAULT_DISPLAY;
}

export async function setDisplayCurrency(userId: string, currency: string): Promise<void> {
  await ensureExpenseTables();
  await pool.query(`update users set expense_currency = $2 where id = $1`, [userId, currency]);
}

// Add the amounts in the player's chosen currency. If rates can't be had, the
// amounts stay as paid rather than failing the page.
export async function withShown<T extends { amountCents: number; currency: string; day: string }>(
  userId: string,
  expenses: T[]
): Promise<Array<T & Shown>> {
  const display = await getDisplayCurrency(userId);
  const foreign = display === AS_PAID ? [] : expenses.filter((x) => x.currency !== display);
  const rates = await ratesWithin(foreign.map((x) => x.day));
  return expenses.map((x) => showIn(x, display, rates.get(x.day)));
}

export async function listExpenses(userId: string, editionId?: string): Promise<ShownExpense[]> {
  await ensureExpenseTables();
  const result = await pool.query<Row>(
    `select ${COLUMNS} from trip_expenses x
       join tournament_editions te on te.id = x.edition_id
      where x.user_id = $1 and ($2::uuid is null or x.edition_id = $2::uuid)
      order by x.created_at desc`,
    [userId, editionId ?? null]
  );
  return withShown(userId, result.rows.map(toExpense));
}

// Null when the tournament doesn't exist.
export async function addExpense(userId: string, expense: Omit<Expense, 'id'>): Promise<ShownExpense | null> {
  await ensureExpenseTables();
  const result = await pool.query<Row>(
    `with x as (
       insert into trip_expenses (user_id, edition_id, category, amount_cents, currency, note)
       select $1, id, $3, $4, $5, $6 from tournament_editions where id = $2::uuid
       returning *
     )
     select ${COLUMNS} from x join tournament_editions te on te.id = x.edition_id`,
    [userId, expense.editionId, expense.category, expense.amountCents, expense.currency, expense.note]
  );
  return result.rows[0] ? (await withShown(userId, [toExpense(result.rows[0])]))[0] : null;
}

// Null when it isn't this account's expense. The tournament stays the same.
export async function updateExpense(
  userId: string,
  id: string,
  expense: Omit<Expense, 'id' | 'editionId'>
): Promise<ShownExpense | null> {
  await ensureExpenseTables();
  const result = await pool.query<Row>(
    `with x as (
       update trip_expenses set category = $3, amount_cents = $4, currency = $5, note = $6
        where id = $2::uuid and user_id = $1
       returning *
     )
     select ${COLUMNS} from x join tournament_editions te on te.id = x.edition_id`,
    [userId, id, expense.category, expense.amountCents, expense.currency, expense.note]
  );
  return result.rows[0] ? (await withShown(userId, [toExpense(result.rows[0])]))[0] : null;
}

export async function removeExpense(userId: string, id: string): Promise<boolean> {
  await ensureExpenseTables();
  const result = await pool.query(`delete from trip_expenses where id = $2::uuid and user_id = $1`, [userId, id]);
  return (result.rowCount ?? 0) > 0;
}
