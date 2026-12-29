import { AVAILABLE_SEASONS } from '@/lib/seasons';
import { NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import { pool } from '@/lib/db';
import { ensureLevelConfirmedColumn } from '@/lib/level-confirmed-column';
import { ALL_EDITIONS } from '@/lib/tournament-data';
import { DISCONTINUED_TOURNAMENTS } from '@/lib/discontinued-tournaments';
import { LEVEL_HISTORY } from '@/lib/level-history';
import { FIRST_SEASONS } from '@/lib/first-season';
import { CANCELLED_EDITIONS } from '@/lib/cancelled-editions';
import { ATP_WEEK_SQL, EDITION_IN_ITS_SEASON_SQL } from '@/lib/atp-week';

// The season tournament-data.ts is the authority for; its weeks come from there, not from the date rule.
const CATALOGUE_SEASON = 2026;

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Re-syncs all canonical 2026 tournament data from tournament-data.ts into the DB,
// overwriting any JeffSackmann-imported dates/weeks with the correct ATP scheduled values.
// Also marks any DB editions (for 2026) that are NOT in tournament-data.ts as 'not_held'.
// Safe to run any time — fully idempotent.

export async function GET() {
  await ensureLevelConfirmedColumn();
  const synced = [];
  const failed = [];

  for (const item of ALL_EDITIONS) {
    try {
      const tourResult = await pool.query<{ id: string }>(
        `insert into tournaments (slug, name, city, country, updated_at)
         values ($1, $2, $3, $4, now())
         on conflict (slug) do update set
           name = excluded.name,
           city = excluded.city,
           country = excluded.country,
           updated_at = now()
         returning id`,
        [item.tournament.slug, item.tournament.name, item.tournament.city, item.tournament.country]
      );
      const tournamentId = tourResult.rows[0].id;

      await pool.query(
        `insert into tournament_editions (
           tournament_id, year, week, start_date, end_date, level, surface, indoor,
           source, source_url, status, updated_at
         ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())
         on conflict (tournament_id, year) do update set
           week = excluded.week,
           start_date = excluded.start_date,
           end_date = excluded.end_date,
           level = case when tournament_editions.level_confirmed_on is not null then tournament_editions.level else excluded.level end,
           surface = excluded.surface,
           indoor = excluded.indoor,
           source = excluded.source,
           status = excluded.status,
           updated_at = now()`,
        [
          tournamentId,
          item.edition.year,
          item.edition.week,
          item.edition.start_date,
          item.edition.end_date,
          item.edition.level,
          item.edition.surface,
          item.edition.indoor,
          item.edition.source,
          item.edition.source_url ?? null,
          item.edition.status,
        ]
      );

      synced.push({ slug: item.tournament.slug, year: item.edition.year, week: item.edition.week });
    } catch (err) {
      failed.push({
        slug: item.tournament.slug,
        year: item.edition.year,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Recompute week for every non-current season from its stored start_dates,
  // with the same ATP season rule the importers use (src/lib/atp-week.ts).
  const weekFixResults = await Promise.all(
    AVAILABLE_SEASONS.filter((y) => y !== CATALOGUE_SEASON).map((year) =>
      pool.query<{ count: string }>(
        `update tournament_editions te
         set week = ${ATP_WEEK_SQL('te.start_date', 'te.year')},
             updated_at = now()
         where te.year = $1
           and te.start_date is not null
           and ${EDITION_IN_ITS_SEASON_SQL('te')}`,
        [year]
      )
    )
  );

  // Mark any 2026 editions NOT in tournament-data.ts as 'not_held' so stale
  // rows from earlier imports (JeffSackmann, ATP schedule scrape, etc.) stop
  // appearing on the schedule with wrong weeks / levels. Rows with cuts
  // attached are left alone so user-imported PDF data is never hidden.
  const canonicalSlugs2026 = ALL_EDITIONS
    .filter((item) => item.edition.year === 2026)
    .map((item) => item.tournament.slug);

  const staleResult = await pool.query<{ id: string; slug: string; level: string; week: number | null }>(
    `update tournament_editions te
     set status = 'not_held',
         updated_at = now()
     from tournaments t
     where te.tournament_id = t.id
       and te.year = 2026
       and te.status = 'held'
       and not (t.slug = any($1::text[]))
       -- ITF rows are imported from itftennis.com, never from the canonical
       -- ATP catalogue, and carry no cuts — exempt them from this sweep.
       and te.level not ilike 'ITF%'
       and not exists (
         select 1 from cutoff_snapshots cs
         where cs.tournament_edition_id = te.id
       )
       -- Official-calendar rows are authoritative even before cuts arrive.
       and te.source <> 'atp_official_calendar_pdf'
       -- ...including one another importer has since re-labelled: import-
       -- challenger-season rewrites source on every row it touches, which is
       -- why only ~100 of the 272 official 2026 rows still said so. The
       -- official calendar URL survives in source_url, so key off that too.
       and coalesce(te.source_url, '') not ilike '%atppz.com%'
       and coalesce(te.source_url, '') not ilike '%/calendar-pdfs/%'
     returning te.id, t.slug, te.level, te.week`,
    [canonicalSlugs2026]
  );

  // Enforce the discontinued-tournaments registry on every sync. Any held
  // edition matching a pattern in a year > finalYear (e.g. Zhuhai 2024+)
  // gets marked not_held — applies to every year, not just 2026, so future
  // years stay clean automatically. Rows with cuts attached are NOT skipped
  // here: a discontinued tournament can't have legitimate new cuts, so any
  // cuts on a stale row are themselves orphaned.
  const discontinuedResults: Array<{
    pattern: string;
    finalYear: number;
    hiddenCount: number;
    hiddenRows: Array<{ slug: string; year: number; level: string }>;
  }> = [];
  for (const rule of DISCONTINUED_TOURNAMENTS) {
    const result = await pool.query<{ slug: string; year: number; level: string }>(
      `update tournament_editions te
       set status = 'not_held',
           updated_at = now()
       from tournaments t
       where te.tournament_id = t.id
         and te.status = 'held'
         and te.year > $1
         -- Same reasoning as the stale-row sweep above: an ITF event can
         -- share a city name with an ATP/Challenger one (Tashkent, Gaborone
         -- both have unrelated ITF M15s in 2026) and must never be touched
         -- by a rule written for the tour-level event.
         and te.level not ilike 'ITF%'
         and (t.slug ilike $2 or t.name ilike $2)
       returning t.slug, te.year, te.level`,
      [rule.finalYear, `%${rule.pattern}%`]
    );
    discontinuedResults.push({
      pattern: rule.pattern,
      finalYear: rule.finalYear,
      hiddenCount: result.rowCount ?? 0,
      hiddenRows: result.rows,
    });
  }

  // Enforce the cancelled-editions registry: specific (pattern, year) rows
  // that were cancelled mid-season (Durham 2026 Challenger, etc.). Matches
  // tournament name, slug, OR city via ILIKE — catches automated-importer
  // slug variants like a bare "durham" alongside the canonical
  // "durham-nc-durham". Like the discontinued sweep, this does NOT skip
  // rows with cuts attached, since a cancelled edition's cuts are orphans.
  const cancelledResults: Array<{
    pattern: string;
    year: number;
    hiddenCount: number;
    hiddenRows: Array<{ slug: string; year: number; level: string }>;
  }> = [];
  for (const rule of CANCELLED_EDITIONS) {
    const result = await pool.query<{ slug: string; year: number; level: string }>(
      `update tournament_editions te
       set status = 'not_held',
           updated_at = now()
       from tournaments t
       where te.tournament_id = t.id
         and te.status = 'held'
         and te.year = $1
         -- Tashkent and Gaborone both carry an unrelated ITF M15 the same
         -- year; a bare pattern would otherwise cancel those too.
         and te.level not ilike 'ITF%'
         and (t.slug ilike $2 or t.name ilike $2 or t.city ilike $2)
       returning t.slug, te.year, te.level`,
      [rule.year, `%${rule.pattern}%`]
    );
    cancelledResults.push({
      pattern: rule.pattern,
      year: rule.year,
      hiddenCount: result.rowCount ?? 0,
      hiddenRows: result.rows,
    });
  }

  // Put back the level a tournament had at the time (see src/lib/level-history.ts). Runs after the
  // upserts above so a newer level copied onto an old edition does not stick.
  let levelsRestored = 0;
  for (const rule of LEVEL_HISTORY) {
    const res = await pool.query(
      `update tournament_editions te
       set level = $1, updated_at = now()
       from tournaments t
       where te.tournament_id = t.id and t.slug = $2 and te.year < $3 and te.level is distinct from $1`,
      [rule.level, rule.slug, rule.beforeYear]
    );
    levelsRestored += res.rowCount ?? 0;
  }

  // Hide seasons from before a tournament existed (see src/lib/first-season.ts).
  let beforeFirstSeasonHidden = 0;
  for (const rule of FIRST_SEASONS) {
    const res = await pool.query(
      `update tournament_editions te
       set status = 'not_held', updated_at = now()
       from tournaments t
       where te.tournament_id = t.id and t.slug = $1 and te.year < $2 and te.status = 'held'`,
      [rule.slug, rule.year]
    );
    beforeFirstSeasonHidden += res.rowCount ?? 0;
  }

  // Bust the schedule cache so the home page reflects this sync immediately
  // instead of waiting up to 5 minutes for the unstable_cache revalidate
  // window to expire. Tag matches the one set on getCachedSchedule() in
  // src/app/page.tsx.
  try {
    revalidateTag('schedule');
  } catch {
    // revalidateTag can throw in dev/test environments without the cache
    // runtime; safe to swallow — DB write already happened.
  }

  return NextResponse.json({
    ok: failed.length === 0,
    syncedCount: synced.length,
    failedCount: failed.length,
    weeksRecomputedFor2024: weekFixResults[0].rowCount ?? 0,
    weeksRecomputedFor2025: weekFixResults[1].rowCount ?? 0,
    staleHiddenCount: staleResult.rowCount ?? 0,
    staleHidden: staleResult.rows,
    discontinuedSweeps: discontinuedResults,
    cancelledSweeps: cancelledResults,
    levelsRestored,
    beforeFirstSeasonHidden,
    cacheRevalidated: true,
    failed,
  });
}
