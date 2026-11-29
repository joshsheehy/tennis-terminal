-- Private trip expenses per account and tournament week. Amounts are whole
-- hundredths in the currency paid (no conversion). Also created lazily by
-- ensureExpenseTables() (src/lib/expenses.ts). The merge tools move rows to
-- the surviving edition (src/lib/saved-tournaments-repoint.ts).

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
create index if not exists trip_expenses_user_idx on trip_expenses (user_id, edition_id);

-- The currency the player wants totals shown in (null = USD, 'PAID' = no
-- conversion), and one row of exchange rates per day (src/lib/fx.ts).
alter table users add column if not exists expense_currency text;
create table if not exists fx_rates (day date primary key, rates jsonb not null);

-- How a player finished and what it paid, one row per account, tournament and
-- event (src/lib/trip-results.ts).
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
