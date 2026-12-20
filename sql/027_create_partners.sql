-- Doubles partner finder. One claimed ATP name per account, one post per week,
-- requests between two players, and pairs that only those two can see.
-- There is no free text anywhere: every field is picked from a fixed list.
--
-- Also created lazily at runtime by ensurePartnerTables() (src/lib/partners.ts),
-- so applying this file by hand is optional. Everything cascades with the
-- account, so deleting an account removes it all.

create table if not exists partner_profiles (
  user_id uuid primary key references users(id) on delete cascade,
  player_key text not null,               -- PlayerEntry.key (ATP id, or name|country)
  name_key text not null unique,          -- one account per player
  name text not null,
  country text not null,
  created_at timestamptz not null default now()
);

create table if not exists partner_posts (
  user_id uuid not null references users(id) on delete cascade,
  week date not null,                     -- Monday of the tournament week
  edition_ids uuid[] not null,
  side text not null default 'either' check (side in ('deuce', 'ad', 'either')),
  created_at timestamptz not null default now(),
  primary key (user_id, week)
);

create table if not exists partner_requests (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null references users(id) on delete cascade,
  to_user uuid not null references users(id) on delete cascade,
  week date not null,
  status text not null default 'pending' check (status in ('pending', 'declined')),
  created_at timestamptz not null default now(),
  unique (from_user, to_user, week)
);

-- Two rows per pair, one each way, so a player can hold only one partner a week.
create table if not exists partner_pairs (
  week date not null,
  user_id uuid not null references users(id) on delete cascade,
  partner_id uuid not null references users(id) on delete cascade,
  edition_ids uuid[] not null,
  created_at timestamptz not null default now(),
  primary key (week, user_id)
);

create table if not exists partner_blocks (
  blocker uuid not null references users(id) on delete cascade,
  blocked uuid not null references users(id) on delete cascade,
  primary key (blocker, blocked)
);

create table if not exists partner_reports (
  id uuid primary key default gen_random_uuid(),
  reporter uuid not null references users(id) on delete cascade,
  reported uuid not null references users(id) on delete cascade,
  reason text not null check (reason in ('not_them', 'abuse')),
  created_at timestamptz not null default now(),
  unique (reporter, reported, reason)
);

-- Accounts the operator removed: they cannot claim a name again.
create table if not exists partner_bans (
  user_id uuid primary key references users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- For rate limits only.
create table if not exists partner_actions (
  user_id uuid not null references users(id) on delete cascade,
  kind text not null,
  created_at timestamptz not null default now()
);
create index if not exists partner_actions_user_idx on partner_actions (user_id, kind, created_at);
