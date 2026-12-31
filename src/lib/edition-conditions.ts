import { createHash } from 'node:crypto';
import { slamBall } from './slam-balls';
import { pool, withTransaction } from './db';
import type { SheetCapture } from './detail-sheet-capture';
import { applyCoordinateOverrides } from './geocode-backfill';
import { climateWindows, summarizeClimate, type ClimateSummary, type DailyWeather, type EditionConditions, type SheetConditions } from './conditions';
import { overrideCodeFor } from './ptl-code-overrides';
import { detailSheetUrl, levelGetsDetailSheet, resolveTournamentPtlCode } from './tournament-links';

// Storage for EditionConditions: one row per edition, filled by two syncs —
// /api/conditions/climate (Open-Meteo, from Railway) and /api/conditions/sheet
// (detail-sheet PDFs a GitHub runner downloads; protennislive.com rate-limits
// Railway). Created lazily like the other tables; sql/021_create_edition_conditions.sql
// is the schema of record.

export const CONDITIONS_CACHE_TAG = 'edition-conditions';

// Latest start date both syncs and the Builder cover; null means no limit.
// The rollout ended at 2026-12-31, which left every 2027 card without
// conditions, so keep this null: the syncs' `weeks` window already bounds them.
export const CONDITIONS_THROUGH: string | null = null;
const ROLLOUT_FILTER = `($ROLLOUT::date is null or te.start_date <= $ROLLOUT::date)`;

let ensured: Promise<void> | null = null;

export function ensureConditionsTable(): Promise<void> {
  ensured ??= pool
    .query(
      `create table if not exists edition_conditions (
         edition_id uuid primary key references tournament_editions(id) on delete cascade,
         elevation_m integer,
         temp_high_c smallint,
         temp_low_c smallint,
         humidity_pct smallint,
         climate_updated_at timestamptz,
         ball text,
         sheet_surface text,
         sheet_url text,
         sheet_checked_at timestamptz,
         updated_at timestamptz not null default now()
       )`
    )
    // Court brand, rainy days and wind were collected at first and aren't wanted.
    .then(() =>
      pool.query(
        `alter table edition_conditions
           drop column if exists court_brand,
           drop column if exists rain_days,
           drop column if exists wind_kmh`
      )
    )
    .then(() => undefined)
    .catch((error) => {
      ensured = null;
      throw error;
    });
  return ensured;
}

// Sheets are posted only weeks before an event, so until this season's is read
// the card shows the ball from the season before, labelled with that year.
const LAST_SEASON_BALL = `(select p.ball from tournament_editions pe
          join edition_conditions p on p.edition_id = pe.id
          where pe.tournament_id = te.tournament_id and pe.year = te.year - 1 and p.ball is not null
          order by pe.start_date desc limit 1)`;

export function ballToShow(ball: string | null, lastBall: string | null, year: number): string | null {
  if (ball) return ball;
  return lastBall ? `${lastBall} (${year - 1})` : null;
}

/** Conditions for these editions (an itinerary's stops), keyed by edition id. */
export async function loadConditionsForEditions(editionIds: string[]): Promise<Record<string, EditionConditions>> {
  if (editionIds.length === 0) return {};
  await ensureConditionsTable();
  const result = await pool.query<{
    edition_id: string;
    elevation_m: number | null;
    temp_high_c: number | null;
    temp_low_c: number | null;
    humidity_pct: number | null;
    ball: string | null;
    year: number;
    slug: string;
    last_ball: string | null;
  }>(
    `select ec.edition_id, ec.elevation_m, ec.temp_high_c, ec.temp_low_c, ec.humidity_pct, ec.ball,
       te.year, t.slug, ${LAST_SEASON_BALL} as last_ball
     from edition_conditions ec
     join tournament_editions te on te.id = ec.edition_id
     join tournaments t on t.id = te.tournament_id
     where ec.edition_id = any($1::uuid[]) and ${ROLLOUT_FILTER.replaceAll('$ROLLOUT', '$2')}`,
    [editionIds, CONDITIONS_THROUGH]
  );
  return Object.fromEntries(result.rows.map((row) => [row.edition_id, toConditions(row)]));
}

function toConditions(row: {
  elevation_m: number | null;
  temp_high_c: number | null;
  temp_low_c: number | null;
  humidity_pct: number | null;
  ball: string | null;
  year: number;
  slug: string;
  last_ball: string | null;
}): EditionConditions {
  return {
    elevation: row.elevation_m,
    high: row.temp_high_c,
    low: row.temp_low_c,
    humidity: row.humidity_pct,
    ball: ballToShow(row.ball ?? slamBall(row.slug, row.year), row.last_ball, row.year),
  };
}

/** Conditions for every edition in `year` that has any, keyed by edition id. */
export async function loadConditionsForYear(year: number): Promise<Record<string, EditionConditions>> {
  await ensureConditionsTable();
  const result = await pool.query<{
    edition_id: string;
    elevation_m: number | null;
    temp_high_c: number | null;
    temp_low_c: number | null;
    humidity_pct: number | null;
    ball: string | null;
    year: number;
    slug: string;
    last_ball: string | null;
  }>(
    `select ec.edition_id, ec.elevation_m, ec.temp_high_c, ec.temp_low_c, ec.humidity_pct, ec.ball,
       te.year, t.slug, ${LAST_SEASON_BALL} as last_ball
     from edition_conditions ec
     join tournament_editions te on te.id = ec.edition_id
     join tournaments t on t.id = te.tournament_id
     where te.year = $1 and ${ROLLOUT_FILTER.replaceAll('$ROLLOUT', '$2')}`,
    [year, CONDITIONS_THROUGH]
  );
  return Object.fromEntries(result.rows.map((row) => [row.edition_id, toConditions(row)]));
}

export type ClimateTarget = { editionId: string; name: string; startDate: string; latitude: number; longitude: number };

/**
 * Move venues stored at a wrong point (geocode.ts COORDINATE_OVERRIDES) and,
 * in the same transaction, clear the weather and elevation their editions got
 * from that point, so this sync fetches them again.
 */
async function repointOverriddenVenues(): Promise<void> {
  await withTransaction(async (client) => {
    const moved = await applyCoordinateOverrides(client);
    if (moved.length === 0) return;
    await client.query(
      `update edition_conditions ec
       set elevation_m = null, temp_high_c = null, temp_low_c = null,
           humidity_pct = null, climate_updated_at = null, updated_at = now()
       from tournament_editions te
       where te.id = ec.edition_id and te.tournament_id = any($1::uuid[])`,
      [moved]
    );
  });
}

/** Held editions starting from last week to `weeks` ahead, with coordinates and no climate yet. */
export async function climateTargets(weeks: number): Promise<ClimateTarget[]> {
  await ensureConditionsTable();
  await repointOverriddenVenues();
  const result = await pool.query<ClimateTarget>(
    `select te.id as "editionId", t.name, te.start_date::text as "startDate", t.latitude, t.longitude
     from tournament_editions te
     join tournaments t on t.id = te.tournament_id
     left join edition_conditions ec on ec.edition_id = te.id
     where te.status = 'held'
       and t.latitude is not null and t.longitude is not null
       and te.start_date between current_date - 7 and current_date + ($1::int * 7)
       and ${ROLLOUT_FILTER.replaceAll('$ROLLOUT', '$2')}
       and ec.climate_updated_at is null
     order by te.start_date, t.name`,
    [weeks, CONDITIONS_THROUGH]
  );
  return result.rows;
}

/**
 * The furthest ahead weather can be filled. It averages the same week in past
 * seasons, so last year's week must already be over (Open-Meteo rejects future
 * dates): two weeks short of a full year leaves room for its few days' delay.
 */
export const CLIMATE_MAX_WEEKS = 50;

/** Upcoming editions the weather sync can never fill because their venue has no coordinates. */
export async function editionsMissingCoordinates(weeks: number): Promise<string[]> {
  const result = await pool.query<{ label: string }>(
    `select te.start_date::text || ' ' || t.name as label
     from tournament_editions te
     join tournaments t on t.id = te.tournament_id
     where te.status = 'held'
       and (t.latitude is null or t.longitude is null)
       and te.start_date between current_date - 7 and current_date + ($1::int * 7)
     order by te.start_date, t.name`,
    [weeks]
  );
  return result.rows.map((row) => row.label);
}

export type ConditionsCoverage = { group: string; editions: number; weather: number; elevation: number; ball: number };

/** How many of a season's held editions have each part of the Conditions block. */
export async function conditionsCoverage(year: number): Promise<ConditionsCoverage[]> {
  await ensureConditionsTable();
  const result = await pool.query<ConditionsCoverage>(
    `select case when te.level ilike 'Challenger%' then 'Challenger'
                 when te.level ilike 'ATP%' then 'ATP'
                 when te.level ilike 'Grand Slam%' then 'Grand Slam'
                 else 'ITF and other' end as "group",
            count(*)::int as editions,
            count(ec.temp_high_c)::int as weather,
            count(ec.elevation_m)::int as elevation,
            count(ec.ball)::int as ball
     from tournament_editions te
     left join edition_conditions ec on ec.edition_id = te.id
     where te.status = 'held' and te.year = $1
     group by 1 order by 1`,
    [year]
  );
  return result.rows;
}

const OPEN_METEO_UA = { 'User-Agent': 'TennisCuts conditions sync (tenniscuts.com)' };

async function openMeteo<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: OPEN_METEO_UA, cache: 'no-store' });
  if (!response.ok) throw new Error(`Open-Meteo ${response.status} for ${url.split('?')[0]}`);
  return (await response.json()) as T;
}

/**
 * The edition week's weather in each of the five seasons before, plus the
 * venue's elevation. One small archive request per season (seven days each)
 * rather than five years of daily data, which Open-Meteo weighs as dozens of calls.
 */
export async function fetchClimate(target: ClimateTarget): Promise<{ climate: ClimateSummary | null; elevation: number | null }> {
  const windows = climateWindows(target.startDate);
  const days: DailyWeather[] = [];
  for (const window of windows) {
    const params = new URLSearchParams({
      latitude: String(target.latitude),
      longitude: String(target.longitude),
      start_date: window.start,
      end_date: window.end,
      daily: 'temperature_2m_max,temperature_2m_min,relative_humidity_2m_mean',
      timezone: 'auto',
    });
    const data = await openMeteo<{ daily?: Record<string, Array<number | null>> }>(`https://archive-api.open-meteo.com/v1/archive?${params}`);
    const daily = data.daily ?? {};
    const count = daily.temperature_2m_max?.length ?? 0;
    for (let i = 0; i < count; i += 1) {
      days.push({
        high: daily.temperature_2m_max?.[i] ?? null,
        low: daily.temperature_2m_min?.[i] ?? null,
        humidity: daily.relative_humidity_2m_mean?.[i] ?? null,
      });
    }
  }
  const elevation = await openMeteo<{ elevation?: number[] }>(
    `https://api.open-meteo.com/v1/elevation?latitude=${target.latitude}&longitude=${target.longitude}`
  );
  const metres = elevation.elevation?.[0];
  return { climate: summarizeClimate(days), elevation: metres == null ? null : Math.round(metres) };
}

export async function saveClimate(editionId: string, climate: ClimateSummary | null, elevation: number | null): Promise<void> {
  await ensureConditionsTable();
  await pool.query(
    `insert into edition_conditions (edition_id, elevation_m, temp_high_c, temp_low_c, humidity_pct, climate_updated_at, updated_at)
     values ($1, $2, $3, $4, $5, now(), now())
     on conflict (edition_id) do update set
       elevation_m = excluded.elevation_m,
       temp_high_c = excluded.temp_high_c,
       temp_low_c = excluded.temp_low_c,
       humidity_pct = excluded.humidity_pct,
       climate_updated_at = now(),
       updated_at = now()`,
    [editionId, elevation, climate?.high ?? null, climate?.low ?? null, climate?.humidity ?? null]
  );
}

export type SheetTarget = { editionId: string; name: string; startDate: string; url: string };

// A sheet is often posted with blanks the tournament fills in later, so an
// incomplete one is read again after this long.
const SHEET_RECHECK_DAYS = 3;
// Tournaments edit their sheets until the event — Trnava's ball changed three
// weeks out, Nov 2026 — so an upcoming sheet is read again on a schedule: every
// SOON_REFRESH_DAYS once the event is SOON_DAYS away, weekly before that, and
// never once it has started. Each version lands in detail_sheet_snapshots.
const SOON_DAYS = 21;
const SOON_REFRESH_DAYS = 2;
const SHEET_REFRESH_DAYS = 7;

/**
 * ATP/Challenger editions starting from last week to `weeks` ahead whose
 * detail sheet hasn't been read, was read without a ball and is due a re-read,
 * or hasn't started yet and is due its scheduled re-read (see SOON_DAYS).
 * Never-read sheets go first. `recheck` re-reads every incomplete sheet now.
 * `missingCode` names the due editions no code is known for: their sheet can't
 * be found until one is added to ptl-code-overrides.ts.
 * The code comes from the same places /ds uses (catalogue, stored posting
 * URLs, ptl-code-overrides.ts).
 */
export async function sheetTargets(
  weeks: number,
  limit: number,
  recheck = false,
  // Backfill one past season's sheets instead of the upcoming window.
  season: number | null = null
): Promise<{ targets: SheetTarget[]; missingCode: string[] }> {
  await ensureConditionsTable();
  const editions = await pool.query<{ editionId: string; slug: string; name: string; startDate: string; year: number; level: string; sourceUrl: string | null }>(
    `select te.id as "editionId", t.slug, t.name, te.start_date::text as "startDate", te.year, te.level, te.source_url as "sourceUrl"
     from tournament_editions te
     join tournaments t on t.id = te.tournament_id
     left join edition_conditions ec on ec.edition_id = te.id
     where te.status = 'held'
       and case when $8::int is null
                then te.start_date between current_date - 7 and current_date + ($1::int * 7)
                else te.year = $8::int and te.start_date < current_date end
       and ${ROLLOUT_FILTER.replaceAll('$ROLLOUT', '$4')}
       and (ec.sheet_checked_at is null
            or (ec.ball is null
                and ($3 or ec.sheet_checked_at < now() - ($2::int * interval '1 day')))
            or (te.start_date > current_date
                and ec.sheet_checked_at < now() - (case when te.start_date <= current_date + $6::int
                                                       then $7::int else $5::int end * interval '1 day')))
     order by (ec.sheet_checked_at is not null), te.start_date, t.name`,
    [weeks, SHEET_RECHECK_DAYS, recheck, CONDITIONS_THROUGH, SHEET_REFRESH_DAYS, SOON_DAYS, SOON_REFRESH_DAYS, season]
  );
  const eligible = editions.rows.filter((row) => levelGetsDetailSheet(row.level));
  if (eligible.length === 0) return { targets: [], missingCode: [] };

  // Any season's stored posting URL carries the tournament's code.
  const urls = await pool.query<{ slug: string; url: string | null }>(
    `select distinct t.slug, te.source_url as url
     from tournament_editions te join tournaments t on t.id = te.tournament_id
     where t.slug = any($1) and te.source_url like '%protennislive.com/posting/%'
     union
     select distinct t.slug, substring(cs.source_notes from 'protennislive\\.com/posting/[0-9]{4}/[0-9]+') as url
     from cutoff_snapshots cs
     join tournament_editions te on te.id = cs.tournament_edition_id
     join tournaments t on t.id = te.tournament_id
     where t.slug = any($1) and cs.source_notes like '%protennislive.com/posting/%'`,
    [eligible.map((row) => row.slug)]
  );
  const urlsBySlug = new Map<string, string[]>();
  for (const { slug, url } of urls.rows) {
    if (url) urlsBySlug.set(slug, [...(urlsBySlug.get(slug) ?? []), url]);
  }

  const targets: SheetTarget[] = [];
  const missingCode: string[] = [];
  for (const row of eligible) {
    const code = resolveTournamentPtlCode(row.slug, [row.sourceUrl, ...(urlsBySlug.get(row.slug) ?? [])]) ?? overrideCodeFor(row.slug);
    if (!code) {
      missingCode.push(`${row.startDate} ${row.name}`);
      continue;
    }
    if (targets.length >= limit) continue;
    targets.push({ editionId: row.editionId, name: row.name, startDate: row.startDate, url: detailSheetUrl(code, row.year) });
  }
  return { targets, missingCode };
}

export async function saveSheet(editionId: string, sheet: SheetConditions, url: string | null): Promise<void> {
  await ensureConditionsTable();
  await pool.query(
    `insert into edition_conditions (edition_id, ball, sheet_surface, sheet_url, sheet_checked_at, updated_at)
     values ($1, $2, $3, $4, now(), now())
     on conflict (edition_id) do update set
       ball = coalesce(excluded.ball, edition_conditions.ball),
       sheet_surface = coalesce(excluded.sheet_surface, edition_conditions.sheet_surface),
       sheet_url = coalesce(excluded.sheet_url, edition_conditions.sheet_url),
       sheet_checked_at = now(),
       updated_at = now()`,
    [editionId, sheet.ball, sheet.surface, url]
  );
}

// ─── Detail sheet archive ─────────────────────────────────────────────────────
// Everything on each sheet read (full text, every labelled field, contacts,
// phones, emails, links), one row per distinct version, so hotel, transport
// and contact details are on hand for later. Not shown anywhere yet.
// sql/023_create_detail_sheet_snapshots.sql is the schema of record.

let archiveEnsured: Promise<void> | null = null;

function ensureSheetArchive(): Promise<void> {
  archiveEnsured ??= pool
    .query(
      `create table if not exists detail_sheet_snapshots (
         id bigserial primary key,
         edition_id uuid not null references tournament_editions(id) on delete cascade,
         sheet_url text,
         fetched_at timestamptz not null default now(),
         content_hash text not null,
         row_text text not null,
         fields jsonb not null default '{}'::jsonb,
         contacts jsonb not null default '[]'::jsonb,
         phones text[] not null default '{}',
         emails text[] not null default '{}',
         links text[] not null default '{}'
       );
       create index if not exists detail_sheet_snapshots_edition_idx
         on detail_sheet_snapshots (edition_id, fetched_at desc);`
    )
    .then(() => undefined)
    .catch((error) => {
      archiveEnsured = null;
      throw error;
    });
  return archiveEnsured;
}

const foldPlace = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');

/** Whether a sheet names the event's city ("Pune 2" -> "Pune"); if not, the code may be another event's. */
export function sheetNamesCity(rowText: string, city: string): boolean {
  return foldPlace(rowText).includes(foldPlace(city.replace(/\(.*\)|,.*$/g, '')));
}

const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** The start date a sheet prints near its top ("24 November - 30 November 2025", "8 - 15 May 2022"). */
export function sheetStartDate(rowText: string): Date | null {
  for (const line of rowText.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 25)) {
    const two = line.match(/(\d{1,2})\s+([A-Za-z]+)\s*[\u2014\u2013-]\s*\d{1,2}\s+([A-Za-z]+)\s+(20\d\d)/);
    if (two) {
      const from = MONTH_NAMES.indexOf(two[2].toLowerCase());
      const to = MONTH_NAMES.indexOf(two[3].toLowerCase());
      if (from >= 0 && to >= 0) return new Date(Date.UTC(Number(two[4]) - (from > to ? 1 : 0), from, Number(two[1])));
    }
    const one = line.match(/(\d{1,2})\s*[\u2014\u2013-]\s*\d{1,2}\s+([A-Za-z]+)\s+(20\d\d)/);
    if (one) {
      const month = MONTH_NAMES.indexOf(one[2].toLowerCase());
      if (month >= 0) return new Date(Date.UTC(Number(one[3]), month, Number(one[1])));
    }
  }
  return null;
}

const farApart = (printed: Date, start: string) => Math.abs(printed.getTime() - Date.parse(`${start.slice(0, 10)}T00:00:00Z`)) > 7 * 86_400_000;

/** A sheet that prints a start more than a week from the event's is another event's: codes get reused. */
export async function sheetIsForAnotherWeek(editionId: string, rowText: string): Promise<boolean> {
  const printed = sheetStartDate(rowText);
  if (!printed) return false;
  const result = await pool.query<{ start: string }>(`select start_date::text as start from tournament_editions where id = $1`, [editionId]);
  return result.rows.length > 0 && farApart(printed, result.rows[0].start);
}

/** Remove what was read from a sheet that turned out to be another event's. */
export async function clearSheet(editionId: string): Promise<number> {
  await ensureSheetArchive();
  await pool.query(`delete from detail_sheet_snapshots where edition_id = $1`, [editionId]);
  const result = await pool.query(
    `update edition_conditions set ball = null, sheet_surface = null, updated_at = now() where edition_id = $1`,
    [editionId]
  );
  return result.rowCount ?? 0;
}

/** A season's editions whose latest archived sheet prints a start more than a week from theirs. */
export async function sheetsForAnotherWeek(year: number): Promise<{ checked: number; undated: number; wrong: string[] }> {
  await ensureSheetArchive();
  const result = await pool.query<{ id: string; label: string; start: string; row_text: string }>(
    `select distinct on (te.id) te.id, te.start_date::text || ' ' || t.name as label, te.start_date::text as start, ds.row_text
     from detail_sheet_snapshots ds
     join tournament_editions te on te.id = ds.edition_id
     join tournaments t on t.id = te.tournament_id
     where te.year = $1 and te.status = 'held'
     order by te.id, ds.fetched_at desc`,
    [year]
  );
  let undated = 0;
  const wrong: string[] = [];
  for (const row of result.rows) {
    const printed = sheetStartDate(row.row_text);
    if (!printed) undated += 1;
    else if (farApart(printed, row.start)) {
      wrong.push(`${row.label}: sheet says ${printed.toISOString().slice(0, 10)} [${row.id}]`);
    }
  }
  return { checked: result.rows.length, undated, wrong };
}

/** A season's editions whose latest archived sheet never names their city. */
export async function sheetsNamingAnotherCity(year: number): Promise<string[]> {
  await ensureSheetArchive();
  const result = await pool.query<{ label: string; city: string; row_text: string }>(
    `select distinct on (te.id) te.start_date::text || ' ' || t.name as label, t.city, ds.row_text
     from detail_sheet_snapshots ds
     join tournament_editions te on te.id = ds.edition_id
     join tournaments t on t.id = te.tournament_id
     where te.year = $1 and te.status = 'held'
     order by te.id, ds.fetched_at desc`,
    [year]
  );
  return result.rows.filter((row) => row.city && !sheetNamesCity(row.row_text, row.city)).map((row) => `${row.label} (${row.city})`);
}

/** Keep this read of the sheet unless it's identical to the last one kept. Returns whether it was new. */
export async function archiveSheet(editionId: string, url: string | null, rowText: string, capture: SheetCapture): Promise<boolean> {
  if (capture.placeholder) return false;
  await ensureSheetArchive();
  const hash = createHash('sha256').update(rowText).digest('hex');
  const result = await pool.query(
    `insert into detail_sheet_snapshots (edition_id, sheet_url, content_hash, row_text, fields, contacts, phones, emails, links)
     select $1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9
     where not exists (
       select 1 from (
         select content_hash from detail_sheet_snapshots
         where edition_id = $1 order by fetched_at desc limit 1
       ) latest where latest.content_hash = $3
     )`,
    [
      editionId,
      url,
      hash,
      rowText,
      JSON.stringify(capture.fields),
      JSON.stringify(capture.contacts),
      capture.phones,
      capture.emails,
      capture.links,
    ]
  );
  return (result.rowCount ?? 0) > 0;
}
