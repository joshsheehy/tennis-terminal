import { pool } from './db';
import type { Calendar, Finding } from './live-levels';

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

/** Records a run and returns the problems that are ready to be messaged for the first time. */
export async function recordLiveCheck(run: { calendar: Calendar; complete: boolean; received: number; shortMonths: string[]; findings: Finding[] }) {
  await pool.query('insert into live_calendar_runs (calendar, complete, received, short_months) values ($1, $2, $3, $4)', [
    run.calendar,
    run.complete,
    run.received,
    run.shortMonths.join(', '),
  ]);
  for (const f of run.findings) {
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
  // Only a complete read can show that a problem is gone.
  if (run.complete) {
    await pool.query(
      `update live_calendar_findings set resolved_on = current_date
       where calendar = $1 and resolved_on is null and not (key = any($2::text[]))`,
      [run.calendar, run.findings.map((f) => f.key)]
    );
  }
  // A month that has only just opened can be half filled, so a dropped event must be seen on two days.
  const due = await pool.query<{ message: string }>(
    `update live_calendar_findings set notified_on = current_date
     where calendar = $1 and resolved_on is null and notified_on is null and last_seen = current_date
       and (kind <> 'dropped' or first_seen < current_date)
     returning message`,
    [run.calendar]
  );
  return due.rows.map((r) => r.message);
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
