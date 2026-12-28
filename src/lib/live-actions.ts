import slugify from 'slugify';
import { pool } from './db';
import { getAtpWeekForSeason, getAtpEditionYearForStartDate } from './atp-week';
import { cityKey, type Action, type Calendar } from './live-levels';

// Carries out what the live calendar check decided. The live_* columns are what stop other jobs from
// undoing it (see live-pins.ts).

const week = (date: string, year: number) => getAtpWeekForSeason(date, year);

export async function applyAction(calendar: Calendar, action: Action) {
  if (action.kind === 'level') {
    await pool.query(
      `update tournament_editions set live_level = $2, level = $2, level_confirmed_on = current_date, updated_at = now() where id::text = $1`,
      [action.edition.editionId, action.to]
    );
  } else if (action.kind === 'move') {
    await pool.query(
      `update tournament_editions
       set live_old_date = start_date, live_start_date = $2, live_week = $3, start_date = $2,
           week = coalesce($3, week), live_event_id = $4, updated_at = now()
       where id::text = $1`,
      [action.edition.editionId, action.to, week(action.to, action.edition.year), action.row.id]
    );
    // A Slam's qualifying is its own row and moves with it, but Slams are never moved here.
  } else if (action.kind === 'cancel') {
    await pool.query(`update tournament_editions set live_status = 'not_held', status = 'not_held', updated_at = now() where id::text = $1`, [
      action.edition.editionId,
    ]);
  } else if (action.kind === 'restore') {
    await pool.query(
      `update tournament_editions set live_status = 'held', status = 'held', live_event_id = $2, updated_at = now() where id::text = $1`,
      [action.edition.editionId, action.row.id]
    );
  } else {
    await addEvent(calendar, action);
  }
}

async function addEvent(calendar: Calendar, action: Extract<Action, { kind: 'add' }>) {
  const { row, date, level, surface, indoor, country } = action;
  const year = getAtpEditionYearForStartDate(date, Number(date.slice(0, 4)));
  // Prefer the tournament that has played under this code, then one in the same city, so history stays
  // attached. Either must be free this season.
  const { rows: known } = await pool.query<{ slug: string; name: string; city: string; country: string | null; byCode: boolean; taken: boolean }>(
    `select t.slug, t.name, t.city, t.country,
            exists (select 1 from tournament_editions o where o.tournament_id = t.id and o.source_url ~ ('/posting/\\d+/' || $1 || '/')) as "byCode",
            exists (select 1 from tournament_editions o where o.tournament_id = t.id and o.year = $2) as taken
     from tournaments t
     where exists (select 1 from tournament_editions o where o.tournament_id = t.id
                   and (case when $3 = 'tour' then o.level like 'ATP %' else o.level like 'Challenger%' end))`,
    [row.id, year, calendar]
  );
  const city = cityKey(row.city);
  const home =
    known.find((t) => t.byCode && !t.taken) ??
    known.find((t) => !t.taken && cityKey(t.city) === city && (!t.country || t.country === country));

  let slug = home?.slug;
  let name = home?.name;
  let place = home?.city;
  if (!slug) {
    // A second event in one city gets a numbered name of its own, or it would overwrite the first.
    const base = calendar === 'tour' && row.name?.trim() ? row.name.trim() : row.city.trim();
    const { rows: all } = await pool.query<{ slug: string; name: string; thisSeason: boolean }>(
      `select t.slug, t.name, exists (select 1 from tournament_editions o where o.tournament_id = t.id and o.year = $1) as "thisSeason"
       from tournaments t`,
      [year]
    );
    const slugs = new Set(all.map((t) => t.slug));
    const names = new Set(all.filter((t) => t.thisSeason).map((t) => cityKey(t.name) + (t.name.match(/\d+$/)?.[0] ?? '')));
    const nameKey = (value: string) => cityKey(value) + (value.match(/\d+$/)?.[0] ?? '');
    for (let n = 1; !slug; n++) {
      const candidate = n === 1 ? base : `${base} ${n}`;
      const value = slugify(candidate, { lower: true, strict: true, trim: true });
      if (slugs.has(value) || names.has(nameKey(candidate))) continue;
      slug = value;
      name = candidate;
      place = calendar === 'tour' || n === 1 ? row.city.trim() : `${row.city.trim()} ${n}`;
    }
    await pool.query('insert into tournaments (slug, name, city, country, updated_at) values ($1, $2, $3, $4, now())', [slug, name, place, country]);
  }

  const inserted = await pool.query<{ id: string }>(
    `insert into tournament_editions (tournament_id, year, week, start_date, level, surface, indoor, source, source_url, status, updated_at)
     select id, $2, $3, $4, $5, $6, $7, 'atp_official_calendar_pdf', $8, 'held', now() from tournaments where slug = $1
     returning id::text as id`,
    [slug, year, week(date, year), date, level, surface, indoor, `https://www.atptour.com/en/-/tournaments/calendar/${calendar}`]
  );
  await pool.query(
    `update tournament_editions
     set live_event_id = $2, live_level = level, live_start_date = start_date, live_week = week, live_status = 'held', level_confirmed_on = current_date
     where id::text = $1`,
    [inserted.rows[0].id, row.id]
  );
}
