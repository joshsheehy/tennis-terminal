import { pool } from './db';

// What ATP's website says about an edition, held against every other writer. The nightly PDF and catalogue
// imports, sweeps and repair routes all rewrite dates, levels and status; rather than teach each one, the
// database puts the live_* values back on any update. Only the live calendar check writes live_* columns.

let ready: Promise<unknown> | null = null;
export function ensureLivePins() {
  ready ??= pool
    .query(
      `alter table tournament_editions
         add column if not exists live_event_id text,
         add column if not exists live_level text,
         add column if not exists live_start_date date,
         add column if not exists live_week int,
         add column if not exists live_status text,
         add column if not exists live_old_date date;
       create or replace function keep_live_calendar() returns trigger language plpgsql as $f$
       begin
         if new.live_level is not null then new.level := new.live_level; end if;
         if new.live_start_date is not null then
           new.start_date := new.live_start_date;
           new.week := coalesce(new.live_week, new.week);
         end if;
         if new.live_status is not null then new.status := new.live_status; end if;
         return new;
       end $f$;
       drop trigger if exists keep_live_calendar on tournament_editions;
       create trigger keep_live_calendar before update on tournament_editions
         for each row execute function keep_live_calendar();`
    )
    .catch((error) => {
      ready = null;
      throw error;
    });
  return ready;
}
