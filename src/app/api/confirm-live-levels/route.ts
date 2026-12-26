import { NextRequest, NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import { pool } from '@/lib/db';
import { ensureLevelConfirmedColumn } from '@/lib/level-confirmed-column';
import { matchLiveRows, MAX_LEVEL_CHANGES, type LiveRow, type StoredEdition } from '@/lib/live-levels';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Challenger categories as read from ATP's live calendar (see src/lib/live-levels.ts).
//   POST /api/confirm-live-levels?apply=true
//   { "rows": [ { "id": "7100", "city": "Pune", "date": "2027-02-15", "level": "75" } ] }

export async function POST(request: NextRequest) {
  const apply = request.nextUrl.searchParams.get('apply') === 'true';
  const body = await request.json().catch(() => null);
  const rows: LiveRow[] = Array.isArray(body?.rows) ? body.rows : [];
  const valid = rows.every(
    (r) => /^\d{2,5}$/.test(r?.id) && typeof r.city === 'string' && r.city.trim() && /^20\d{2}-\d{2}-\d{2}$/.test(r.date) && /^\d{1,3}$/.test(r.level)
  );
  if (!rows.length || rows.length > 250 || !valid) {
    return NextResponse.json({ ok: false, error: 'rows must be 1-250 of { id, city, date: YYYY-MM-DD, level }' }, { status: 400 });
  }

  await ensureLevelConfirmedColumn();
  const dates = rows.map((r) => r.date).sort();
  // Only events that have not finished: a past event keeps the level it was played at.
  const { rows: editions } = await pool.query<StoredEdition>(
    `select te.id::text as "editionId", t.slug, t.name, t.city, te.start_date::text as "startDate", te.level,
            coalesce((select array_agg(distinct m[1])
                      from tournament_editions o, regexp_matches(o.source_url, '/posting/\\d+/(\\d+)/', 'g') m
                      where o.tournament_id = t.id), '{}') as codes
     from tournament_editions te
     join tournaments t on t.id = te.tournament_id
     where te.status = 'held' and te.level ilike 'Challenger%'
       and te.start_date >= current_date - 6
       and te.start_date between $1::date - 6 and $2::date + 6`,
    [dates[0], dates[dates.length - 1]]
  );

  const { matched, changes, notOnSite, unknownLevel } = matchLiveRows(rows, editions);
  const tooMany = changes.length > MAX_LEVEL_CHANGES;

  if (apply && !tooMany) {
    for (const { row, edition } of matched) {
      await pool.query(
        `update tournament_editions
         set level = $2, level_confirmed_on = current_date,
             updated_at = case when level = $2 then updated_at else now() end
         where id::text = $1`,
        [edition.editionId, `Challenger ${row.level}`]
      );
    }
    if (changes.length) {
      try {
        revalidateTag('schedule');
      } catch {
        // revalidateTag can throw outside the cache runtime; safe to swallow.
      }
    }
  }

  return NextResponse.json({
    ok: !tooMany,
    apply: apply && !tooMany,
    received: rows.length,
    confirmed: matched.length,
    changes,
    notOnSite,
    unknownLevel: unknownLevel.map((r) => `${r.city} ${r.date}`),
    ...(tooMany ? { error: `${changes.length} level changes in one read: looks like a misread, nothing written` } : {}),
  });
}
