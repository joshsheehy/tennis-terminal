import { pool } from './db';
import { Category, CATEGORIES, isCategory, normalizeReminderHours } from './entry-deadlines';

// Email alert subscribers + a per-(subscriber, deadline) send log so the daily
// alert cron is idempotent and never double-emails. Tables are created lazily
// with `create table if not exists` so a fresh deploy doesn't need a separate
// migration step (mirrors the pattern in /api/setup).

let ensured = false;

export async function ensureSubscriberTables(): Promise<void> {
  if (ensured) return;
  await pool.query(`create extension if not exists pgcrypto;`);
  await pool.query(`
    create table if not exists alert_subscribers (
      id uuid primary key default gen_random_uuid(),
      email text not null unique,
      active boolean not null default true,
      -- Which tour categories this subscriber wants alerts for
      -- (subset of 'atp','challenger','itf','grandslam').
      categories text[] not null default array['atp','challenger'],
      -- Also send doubles advance-entry deadlines (opt-in; singles main draw +
      -- qualifying are always included for the chosen tours).
      include_doubles boolean not null default false,
      -- How many hours before each deadline to email (subset of 24/12/1).
      reminder_hours integer[] not null default array[24],
      unsubscribe_token text not null default encode(gen_random_bytes(16), 'hex'),
      created_at timestamptz not null default now(),
      unsubscribed_at timestamptz
    );
  `);
  // Additive migrations for tables created before these columns existed.
  await pool.query(
    `alter table alert_subscribers
       add column if not exists categories text[] not null default array['atp','challenger'];`
  );
  await pool.query(
    `alter table alert_subscribers
       add column if not exists include_doubles boolean not null default false;`
  );
  await pool.query(
    `alter table alert_subscribers
       add column if not exists reminder_hours integer[] not null default array[24];`
  );
  // Push when new ATP / Challenger tournaments are added to the schedule
  // (opt-in; sql/026). Like the other preferences it applies to the account's
  // phones; `active` (the email switch) never gates it.
  await pool.query(
    `alter table alert_subscribers
       add column if not exists new_tournament_push boolean not null default false;`
  );
  // New people start with it on (existing rows were switched on by the one-time
  // announcement, src/lib/broadcast-new-tournament-alerts.ts); they can turn it off.
  await pool.query(`alter table alert_subscribers alter column new_tournament_push set default true;`);
  await pool.query(`
    create table if not exists alert_sends (
      id uuid primary key default gen_random_uuid(),
      subscriber_id uuid not null references alert_subscribers(id) on delete cascade,
      alert_key text not null,
      sent_at timestamptz not null default now(),
      unique (subscriber_id, alert_key)
    );
  `);
  ensured = true;
}

export type Subscriber = {
  id: string;
  email: string;
  active: boolean;
  categories: Category[];
  include_doubles: boolean;
  reminder_hours: number[];
  unsubscribe_token: string;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(email: string): boolean {
  return EMAIL_RE.test(email);
}

// Keep only recognised categories; fall back to the sensible default when a
// caller sends nothing valid.
export function normalizeCategories(input: unknown): Category[] {
  const arr = Array.isArray(input) ? input : [];
  const valid = arr
    .map((c) => String(c).trim().toLowerCase())
    .filter(isCategory) as Category[];
  const deduped = Array.from(new Set(valid));
  return deduped.length ? deduped : (['atp', 'challenger'] as Category[]);
}

// The signup/preferences forms send a single list of checked options that may
// include the pseudo-value 'doubles' alongside the tour categories. Split it
// into the real tour categories + the doubles opt-in flag. An explicit boolean
// `doublesFlag` (from a JSON `doubles` field) also turns it on.
export function parseSelection(
  input: unknown,
  doublesFlag?: unknown
): { categories: Category[]; includeDoubles: boolean } {
  const arr = Array.isArray(input) ? input.map((c) => String(c).trim().toLowerCase()) : [];
  const includeDoubles = doublesFlag === true || arr.includes('doubles');
  return { categories: normalizeCategories(arr), includeDoubles };
}

// Add (or update) a subscriber. Idempotent on email; re-subscribing also
// refreshes the chosen categories / doubles preference and reactivates.
// `created` is true only when this call inserted a brand-new row (Postgres
// xmax = 0 on an INSERT), which lets callers send a welcome email exactly once.
export async function upsertSubscriber(
  rawEmail: string,
  categories: Category[],
  includeDoubles: boolean,
  reminderHours: number[] = [24]
): Promise<Subscriber & { created: boolean }> {
  await ensureSubscriberTables();
  const email = rawEmail.trim().toLowerCase();
  const result = await pool.query<Subscriber & { created: boolean }>(
    `
    insert into alert_subscribers (email, categories, include_doubles, reminder_hours)
    values ($1, $2, $3, $4)
    on conflict (email) do update
      set active = true, unsubscribed_at = null,
          categories = excluded.categories,
          include_doubles = excluded.include_doubles,
          reminder_hours = excluded.reminder_hours
    returning id, email, active, categories, include_doubles, reminder_hours,
              unsubscribe_token, (xmax = 0) as created
    `,
    [email, categories, includeDoubles, normalizeReminderHours(reminderHours)]
  );
  return result.rows[0];
}

// The public form's insert: an address already on the list is left exactly as it is, because the form cannot tell
// whether the person typing it owns it. Returns null in that case.
export async function addSubscriber(
  rawEmail: string,
  categories: Category[],
  includeDoubles: boolean,
  reminderHours: number[] = [24]
): Promise<Subscriber | null> {
  await ensureSubscriberTables();
  const result = await pool.query<Subscriber>(
    `
    insert into alert_subscribers (email, categories, include_doubles, reminder_hours)
    values ($1, $2, $3, $4)
    on conflict (email) do nothing
    returning id, email, active, categories, include_doubles, reminder_hours, unsubscribe_token
    `,
    [rawEmail.trim().toLowerCase(), categories, includeDoubles, normalizeReminderHours(reminderHours)]
  );
  return result.rows[0] ?? null;
}

export async function getSubscriberByEmail(rawEmail: string): Promise<Subscriber | null> {
  await ensureSubscriberTables();
  const result = await pool.query<Subscriber>(
    `select id, email, active, categories, include_doubles, reminder_hours, unsubscribe_token
       from alert_subscribers
      where email = $1`,
    [rawEmail.trim().toLowerCase()]
  );
  return result.rows[0] ?? null;
}

export async function listActiveSubscribers(): Promise<Subscriber[]> {
  await ensureSubscriberTables();
  const result = await pool.query<Subscriber>(
    `select id, email, active, categories, include_doubles, reminder_hours, unsubscribe_token
       from alert_subscribers
      where active = true
      order by created_at asc`
  );
  return result.rows;
}

// Look up a subscriber by their token (the same token used for unsubscribe
// links). Used by the "edit preferences" page. Returns null for unknown tokens.
export async function getSubscriberByToken(token: string): Promise<Subscriber | null> {
  await ensureSubscriberTables();
  if (!token) return null;
  const result = await pool.query<Subscriber>(
    `select id, email, active, categories, include_doubles, reminder_hours, unsubscribe_token
       from alert_subscribers
      where unsubscribe_token = $1`,
    [token]
  );
  return result.rows[0] ?? null;
}

// Update a subscriber's chosen categories / doubles / reminder-window
// preferences via their token. Editing preferences also re-activates a
// previously-unsubscribed address. Returns the updated subscriber, or null if
// the token is unknown. A null reminderHours leaves the stored windows
// unchanged (a client that predates the field must not silently reset them).
export async function updateCategoriesByToken(
  token: string,
  categories: Category[],
  includeDoubles: boolean,
  reminderHours?: number[] | null
): Promise<Subscriber | null> {
  await ensureSubscriberTables();
  const hours = reminderHours == null ? null : normalizeReminderHours(reminderHours);
  const result = await pool.query<Subscriber>(
    `update alert_subscribers
        set categories = $2, include_doubles = $3,
            reminder_hours = coalesce($4::integer[], reminder_hours),
            active = true, unsubscribed_at = null
      where unsubscribe_token = $1
      returning id, email, active, categories, include_doubles, reminder_hours, unsubscribe_token`,
    [token, categories, includeDoubles, hours]
  );
  return result.rows[0] ?? null;
}

export async function unsubscribeByToken(token: string): Promise<string | null> {
  await ensureSubscriberTables();
  const result = await pool.query<{ email: string }>(
    `update alert_subscribers
        set active = false, unsubscribed_at = now()
      where unsubscribe_token = $1
      returning email`,
    [token]
  );
  return result.rows[0]?.email ?? null;
}

// Try to claim an (subscriber, alert_key) send. Returns true if this call won
// the claim (i.e. it hasn't been sent before), false if already sent. Insert
// happens before the actual email so concurrent cron runs can't double-send.
export async function claimSend(subscriberId: string, alertKey: string): Promise<boolean> {
  await ensureSubscriberTables();
  const result = await pool.query(
    `insert into alert_sends (subscriber_id, alert_key)
     values ($1, $2)
     on conflict (subscriber_id, alert_key) do nothing
     returning id`,
    [subscriberId, alertKey]
  );
  return (result.rowCount ?? 0) > 0;
}

// Undo a claim (used when the actual email send fails, so the next cron run
// retries instead of silently skipping).
export async function releaseSend(subscriberId: string, alertKey: string): Promise<void> {
  await pool.query(
    `delete from alert_sends where subscriber_id = $1 and alert_key = $2`,
    [subscriberId, alertKey]
  );
}

// A signed-in account's alert preferences (the app's Alerts settings). Unlike
// upsertSubscriber / updateCategoriesByToken, this never turns email back on
// as a side effect: `emailOn` is set explicitly, so someone who wants push
// only can keep their preferences with email off.
export type AccountAlertPrefs = {
  exists: boolean;
  emailOn: boolean;
  categories: Category[];
  includeDoubles: boolean;
  reminderHours: number[];
  newTournamentPush: boolean;
};

export async function getAlertPrefsForEmail(rawEmail: string): Promise<AccountAlertPrefs> {
  await ensureSubscriberTables();
  const result = await pool.query<Subscriber & { new_tournament_push: boolean }>(
    `select id, email, active, categories, include_doubles, reminder_hours, unsubscribe_token, new_tournament_push
       from alert_subscribers where email = $1`,
    [rawEmail.trim().toLowerCase()]
  );
  const row = result.rows[0];
  if (!row) {
    return { exists: false, emailOn: false, categories: ['grandslam', 'atp', 'challenger'], includeDoubles: false, reminderHours: [24], newTournamentPush: false };
  }
  return {
    exists: true,
    emailOn: row.active,
    categories: row.categories,
    includeDoubles: row.include_doubles,
    reminderHours: normalizeReminderHours(row.reminder_hours),
    newTournamentPush: row.new_tournament_push,
  };
}

// `newTournamentPush` left undefined keeps what is stored, so a client that
// predates the option (an open page, an older app build) can't switch it off.
export async function saveAlertPrefsForEmail(
  rawEmail: string,
  prefs: {
    categories: Category[];
    includeDoubles: boolean;
    reminderHours: number[];
    emailOn: boolean;
    newTournamentPush?: boolean;
  }
): Promise<{ created: boolean; unsubscribeToken: string }> {
  await ensureSubscriberTables();
  const result = await pool.query<{ created: boolean; unsubscribe_token: string }>(
    `insert into alert_subscribers (email, categories, include_doubles, reminder_hours, active, unsubscribed_at, new_tournament_push)
     values ($1, $2, $3, $4, $5, case when $5 then null else now() end, coalesce($6::boolean, true))
     on conflict (email) do update
       set categories = excluded.categories,
           include_doubles = excluded.include_doubles,
           reminder_hours = excluded.reminder_hours,
           active = excluded.active,
           new_tournament_push = coalesce($6::boolean, alert_subscribers.new_tournament_push),
           unsubscribed_at = case
             when excluded.active then null
             else coalesce(alert_subscribers.unsubscribed_at, now())
           end
     returning (xmax = 0) as created, unsubscribe_token`,
    [
      rawEmail.trim().toLowerCase(),
      prefs.categories,
      prefs.includeDoubles,
      normalizeReminderHours(prefs.reminderHours),
      prefs.emailOn,
      prefs.newTournamentPush ?? null,
    ]
  );
  return { created: result.rows[0].created, unsubscribeToken: result.rows[0].unsubscribe_token };
}

// Re-export so callers can reference the canonical list without a second import.
export { CATEGORIES };
