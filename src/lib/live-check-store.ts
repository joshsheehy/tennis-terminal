import { pool } from './db';
import type { Action, Calendar, Finding } from './live-levels';

// What the daily live-calendar check saw: each run, and every open problem, so a problem is messaged once
// and stays listed until a later complete read no longer shows it.

let ready: Promise<unknown> | null = null;
export function ensureLiveCheckTables() {
  ready ??= pool
    .query(
      `create table if not exists live_calendar_runs (
         calendar text not null, run_at timestamptz not null default now(),
         complete boolean not null, received int not null, short_months text not null default ''
       );
       create table if not exists live_calendar_findings (
         key text primary key, calendar text not null, kind text not null, message text not null,
         first_seen date not null default current_date, last_seen date not null default current_date,
         notified_on date, resolved_on date
       );`
    )
    .catch((error) => {
      ready = null;
      throw error;
    });
  return ready;
}

// More of one kind than this is likelier a misread than news, so it has to hold for longer. It is still
// applied without anyone's say-so.
const BULK: Record<Action['kind'], number> = { level: 8, move: 5, cancel: 5, restore: 8, add: 15 };
const BULK_WAIT_DAYS = 3;

/**
 * Stores what this read saw and returns the actions whose time has come. A level applies at once. Anything
 * else needs a complete read today and an earlier sighting on a previous day.
 */
export async function recordLiveCheck(run: {
  calendar: Calendar;
  complete: boolean;
  received: number;
  shortMonths: string[];
  findings: Finding[];
  actions: Action[];
  write: boolean;
}) {
  const seen = await pool.query<{ key: string; days: number }>(
    `select key, current_date - first_seen as days from live_calendar_findings where calendar = $1 and resolved_on is null`,
    [run.calendar]
  );
  const age = new Map(seen.rows.map((r) => [r.key, r.days]));
  const counts = new Map<string, number>();
  for (const a of run.actions) counts.set(a.kind, (counts.get(a.kind) ?? 0) + 1);
  const due = run.actions.filter((a) => {
    const bulk = (counts.get(a.kind) ?? 0) > BULK[a.kind];
    const wait = bulk ? BULK_WAIT_DAYS : a.kind === 'level' ? 0 : 1;
    return wait === 0 || (run.complete && (age.get(a.key) ?? 0) >= wait);
  });
  const waiting = run.actions.filter((a) => !due.includes(a));
  if (!run.write) return { due, waiting, fresh: [] as string[] };

  await pool.query('insert into live_calendar_runs (calendar, complete, received, short_months) values ($1, $2, $3, $4)', [
    run.calendar,
    run.complete,
    run.received,
    run.shortMonths.join(', '),
  ]);
  const open = [...waiting.map((a) => ({ key: a.key, kind: a.kind, text: a.text })), ...run.findings];
  for (const f of open) {
    await pool.query(
      `insert into live_calendar_findings (key, calendar, kind, message) values ($1, $2, $3, $4)
       on conflict (key) do update set
         message = excluded.message, last_seen = current_date,
         -- One that had gone away and is back counts as new.
         first_seen = case when live_calendar_findings.resolved_on is null then live_calendar_findings.first_seen else current_date end,
         notified_on = case when live_calendar_findings.resolved_on is null then live_calendar_findings.notified_on else null end,
         resolved_on = null`,
      [f.key, run.calendar, f.kind, f.text]
    );
  }
  // Only a complete read can show that something is gone. What was just carried out is finished too.
  await pool.query(
    `update live_calendar_findings set resolved_on = current_date
     where calendar = $1 and resolved_on is null and (key = any($3::text[]) or ($2 and not (key = any($4::text[]))))`,
    [run.calendar, run.complete, due.map((a) => a.key), open.map((f) => f.key)]
  );
  // Only what cannot be applied is worth a message of its own; a waiting action is reported when it happens.
  const fresh = await pool.query<{ message: string }>(
    `update live_calendar_findings set notified_on = current_date
     where calendar = $1 and resolved_on is null and notified_on is null and kind in ('missing', 'moved')
     returning message`,
    [run.calendar]
  );
  return { due, waiting, fresh: fresh.rows.map((r) => r.message) };
}

export async function liveCheckStatus() {
  await ensureLiveCheckTables();
  const runs = await pool.query<{ calendar: string; lastComplete: string | null; daysSinceComplete: number | null }>(
    `select calendar, max(run_at)::date::text as "lastComplete", current_date - max(run_at)::date as "daysSinceComplete"
     from live_calendar_runs where complete group by calendar`
  );
  const open = await pool.query<{ calendar: string; message: string; firstSeen: string }>(
    `select calendar, message, first_seen::text as "firstSeen" from live_calendar_findings
     where resolved_on is null and notified_on is not null order by first_seen, key`
  );
  return { runs: runs.rows, open: open.rows };
}
