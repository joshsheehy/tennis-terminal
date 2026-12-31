import { NextResponse } from 'next/server';
import { pool } from '@/lib/db';
import { FIRST_SEASONS } from '@/lib/first-season';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const notBefore = [FIRST_SEASONS.map((r) => r.slug), FIRST_SEASONS.map((r) => r.year)];

  const thisYear = new Date().getUTCFullYear();

  const historical = await pool.query(
    `
    update tournament_editions te
    set status = 'held',
        updated_at = now()
    where te.year >= 2024 and te.year < $3
      and te.status = 'not_held'
      and exists (
        select 1
        from cutoff_snapshots cs
        where cs.tournament_edition_id = te.id
      )
      -- Seasons from before a tournament existed stay hidden.
      and not exists (
        select 1
        from tournaments t, unnest($1::text[], $2::int[]) as first(slug, year)
        where t.id = te.tournament_id and t.slug = first.slug and te.year < first.year
      )
    `,
    [...notBefore, thisYear]
  );

  const current = await pool.query(
    `
    update tournament_editions te
    set status = 'held',
        updated_at = now()
    where te.year = $3
      and te.status = 'not_held'
      and exists (
        select 1
        from cutoff_snapshots cs
        where cs.tournament_edition_id = te.id
      )
      -- Seasons from before a tournament existed stay hidden.
      and not exists (
        select 1
        from tournaments t, unnest($1::text[], $2::int[]) as first(slug, year)
        where t.id = te.tournament_id and t.slug = first.slug and te.year < first.year
      )
    `,
    [...notBefore, thisYear]
  );

  return NextResponse.json({
    ok: true,
    restoredHistoricalWithCutsCount: historical.rowCount ?? 0,
    restoredCurrentWithCutsCount: current.rowCount ?? 0,
  });
}
