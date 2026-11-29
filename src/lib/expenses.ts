import { pool } from './db';
import { ensureAccountTables } from './accounts';
import type { Expense, ExpenseCategory } from './expenses-core';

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
};

const toExpense = (r: Row): Expense => ({
  id: r.id,
  editionId: r.edition_id,
  category: r.category,
  amountCents: Number(r.amount_cents),
  currency: r.currency,
  note: r.note,
});

const COLUMNS = 'id, edition_id, category, amount_cents, currency, note';

export async function listExpenses(userId: string, editionId?: string): Promise<Expense[]> {
  await ensureExpenseTables();
  const result = await pool.query<Row>(
    `select ${COLUMNS} from trip_expenses
      where user_id = $1 and ($2::uuid is null or edition_id = $2::uuid)
      order by created_at desc`,
    [userId, editionId ?? null]
  );
  return result.rows.map(toExpense);
}

// Null when the tournament doesn't exist.
export async function addExpense(
  userId: string,
  expense: Omit<Expense, 'id'>
): Promise<Expense | null> {
  await ensureExpenseTables();
  const result = await pool.query<Row>(
    `insert into trip_expenses (user_id, edition_id, category, amount_cents, currency, note)
     select $1, te.id, $3, $4, $5, $6 from tournament_editions te where te.id = $2::uuid
     returning ${COLUMNS}`,
    [userId, expense.editionId, expense.category, expense.amountCents, expense.currency, expense.note]
  );
  return result.rows[0] ? toExpense(result.rows[0]) : null;
}

export async function removeExpense(userId: string, id: string): Promise<boolean> {
  await ensureExpenseTables();
  const result = await pool.query(`delete from trip_expenses where id = $2::uuid and user_id = $1`, [userId, id]);
  return (result.rowCount ?? 0) > 0;
}
