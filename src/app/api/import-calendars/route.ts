import { NextResponse } from 'next/server';
import { pool } from '@/lib/db';
import { ensureLevelConfirmedColumn } from '@/lib/level-confirmed-column';
import { ALL_EDITIONS, type TournamentEdition } from '@/lib/tournament-data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function upsertTournamentAndEdition(item: TournamentEdition) {
  const tournamentResult = await pool.query<{ id: string }>(
    `
    insert into tournaments (slug, name, city, country, updated_at)
    values ($1, $2, $3, $4, now())
    on conflict (slug)
    do update set
      name = excluded.name,
      city = excluded.city,
      country = excluded.country,
      updated_at = now()
    returning id
    `,
    [item.tournament.slug, item.tournament.name, item.tournament.city, item.tournament.country]
  );

  const tournamentId = tournamentResult.rows[0].id;

  await pool.query(
    `
    insert into tournament_editions (
      tournament_id,
      year,
      week,
      start_date,
      end_date,
      level,
      surface,
      indoor,
      source,
      source_url,
      status,
      updated_at
    )
    values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())
    on conflict (tournament_id, year)
    do update set
      week = excluded.week,
      start_date = excluded.start_date,
      end_date = excluded.end_date,
      level = case when tournament_editions.level_confirmed_on is not null then tournament_editions.level else excluded.level end,
      surface = excluded.surface,
      indoor = excluded.indoor,
      source = excluded.source,
      -- Never drop a ProTennisLive code already on the row. This upsert runs
      -- twice a night for every edition in the static catalogue, and most
      -- catalogue entries only carry the generic calendar URL — so a code
      -- discover-codes/ptl-code-sync/atp-code-harvest found in between got
      -- silently erased by morning. Same bug, same fix, as official-calendar.ts
      -- (upsertOfficialRow) already applies to the other two importers.
      --
      -- \d must be \\d here: single-backslash \d in a JS template literal
      -- silently collapses to "d" at parse time, so the guard below would
      -- have sent Postgres /posting/d+/d+/ -- matches nothing, always
      -- falling through to the plain overwrite. Same mistake, same note, as
      -- official-calendar.ts.
      source_url = case
        when excluded.source_url ~ '/posting/\\d+/\\d+/' then excluded.source_url
        when tournament_editions.source_url ~ '/posting/\\d+/\\d+/'
          then excluded.source_url || ' | ' ||
               (regexp_match(tournament_editions.source_url, '(https?://[^ |]*/posting/\\d+/\\d+/)'))[1]
        else excluded.source_url
      end,
      status = excluded.status,
      updated_at = now()
    `,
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
      item.edition.source_url,
      item.edition.status,
    ]
  );

  return {
    slug: item.tournament.slug,
    name: item.tournament.name,
    year: item.edition.year,
    week: item.edition.week,
    level: item.edition.level,
  };
}

export async function GET() {
  await ensureLevelConfirmedColumn();
  const imported = [];
  const failed = [];
  const syncedYears = Array.from(new Set(ALL_EDITIONS.map((item) => item.edition.year)));

  for (const item of ALL_EDITIONS) {
    try {
      imported.push(await upsertTournamentAndEdition(item));
    } catch (error) {
      failed.push({
        slug: item.tournament.slug,
        name: item.tournament.name,
        year: item.edition.year,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  }

  const staleCleanup = [];

  // Only run destructive stale cleanup against the current canonical 2026 calendar.
  // Historical 2024/2025 rows are backfilled from actual played tournaments, so the
  // static 2026 calendar is not allowed to mark them as not held.
  const staleCleanupYears = syncedYears.filter((year) => year === 2026);
  const staleCleanupSkippedYears = syncedYears.filter((year) => year !== 2026);

  for (const year of staleCleanupYears) {
    const slugsForYear = Array.from(
      new Set(
        ALL_EDITIONS.filter((item) => item.edition.year === year).map((item) => item.tournament.slug)
      )
    );

    const cleanupResult = await pool.query<{
      slug: string;
      year: number;
      status: string;
    }>(
      `
      update tournament_editions te
      set status = 'not_held',
          updated_at = now()
      from tournaments t
      where te.tournament_id = t.id
        and te.year = $1
        and te.status <> 'not_held'
        and not (t.slug = any($2::text[]))
        -- ITF rows come from itftennis.com, not the canonical ATP catalogue;
        -- this sweep must never hide them.
        and te.level not ilike 'ITF%'
        -- Rows with imported cuts are real tournaments even when they are not
        -- in the canonical catalogue (e.g. challengers merged under a
        -- JeffSackmann slug). Hiding them blanked week 9's challengers:
        -- restore-historical-status only un-hid them at the END of the daily
        -- sync, so any mid-sync failure left them invisible. Mirrors the same
        -- exemption sync-canonical already has.
        and not exists (
          select 1 from cutoff_snapshots cs
          where cs.tournament_edition_id = te.id
        )
        -- Rows imported from the official ATP calendar PDF are authoritative
        -- even before any cut PDF is found (e.g. Fujairah 1 2026): cancelled
        -- events are already skipped at parse time, so never hide these.
        and te.source <> 'atp_official_calendar_pdf'
        -- ...including one another importer has since re-labelled: import-
        -- challenger-season rewrites source on every row it touches, which is
        -- why only ~100 of the 272 official 2026 rows still said so. The
        -- official calendar URL survives in source_url, so key off that too.
        and coalesce(te.source_url, '') not ilike '%atppz.com%'
        and coalesce(te.source_url, '') not ilike '%/calendar-pdfs/%'
      returning t.slug, te.year, te.status
      `,
      [year, slugsForYear]
    );

    staleCleanup.push({
      year,
      markedNotHeldCount: cleanupResult.rowCount ?? 0,
      markedNotHeld: cleanupResult.rows,
    });
  }

  return NextResponse.json({
    ok: failed.length === 0,
    importedCount: imported.length,
    failedCount: failed.length,
    syncedYears,
    staleCleanupYears,
    staleCleanupSkippedYears,
    staleCleanup,
    imported,
    failed,
  });
}
