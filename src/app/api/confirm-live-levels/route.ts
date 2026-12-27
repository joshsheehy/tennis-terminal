import { NextRequest, NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import { pool } from '@/lib/db';
import { ensureLevelConfirmedColumn } from '@/lib/level-confirmed-column';
import { ensureLiveCheckTables, liveCheckStatus, recordLiveCheck } from '@/lib/live-check-store';
import { CALENDARS, compareLiveCalendar, MAX_LEVEL_CHANGES, type Calendar, type LiveRow, type StoredEdition } from '@/lib/live-levels';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// ATP's live calendar as read by the daily routine (see src/lib/live-levels.ts).
//   POST /api/confirm-live-levels?calendar=challenger&apply=true
//   { "rows": [ { "id": "7100", "city": "Pune", "date": "2027-02-15", "level": "75" } ],
//     "months": { "2027-02": 15 } }
//   GET  /api/confirm-live-levels   the last complete read of each calendar and the open problems.

export async function GET() {
  return NextResponse.json({ ok: true, ...(await liveCheckStatus()) });
}

export async function POST(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const apply = params.get('apply') === 'true';
  const calendar = (params.get('calendar') || 'challenger') as Calendar;
  const body = await request.json().catch(() => null);
  const rows: LiveRow[] = Array.isArray(body?.rows) ? body.rows : [];
  const months: Record<string, number> = body?.months && typeof body.months === 'object' ? body.months : {};
  const valid = rows.every(
    (r) => /^\d{2,5}$/.test(r?.id) && typeof r.city === 'string' && r.city.trim() && /^20\d{2}-\d{2}-\d{2}$/.test(r.date) && /^(\d{1,4}|GS|UC|LVR)$/.test(r.level)
  );
  const validMonths = Object.entries(months).every(([m, n]) => /^20\d{2}-\d{2}$/.test(m) && Number.isInteger(n) && n >= 0);
  if (!CALENDARS.includes(calendar) || !rows.length || rows.length > 250 || !valid || !validMonths) {
    return NextResponse.json(
      { ok: false, error: 'calendar challenger|tour; rows 1-250 of { id, city, date: YYYY-MM-DD, level }; months { YYYY-MM: count }' },
      { status: 400 }
    );
  }

  await ensureLevelConfirmedColumn();
  await ensureLiveCheckTables();
  const today = new Date().toISOString().slice(0, 10);
  const lastDate = [...rows.map((r) => r.date), ...Object.keys(months).map((m) => `${m}-28`)].sort().at(-1);
  const { rows: editions } = await pool.query<StoredEdition>(
    `select te.id::text as "editionId", t.slug, t.name, t.city, te.start_date::text as "startDate", te.level,
            coalesce((select array_agg(distinct m[1])
                      from tournament_editions o, regexp_matches(o.source_url, '/posting/\\d+/(\\d+)/', 'g') m
                      where o.tournament_id = t.id), '{}') as codes
     from tournament_editions te
     join tournaments t on t.id = te.tournament_id
     where te.status = 'held'
       and (case when $1 = 'tour' then te.level in ('ATP 250', 'ATP 500', 'ATP 1000', 'Grand Slam', 'Grand Slam Qualifying')
                 else te.level ilike 'Challenger%' end)
       -- Well before the rows that are acted on, so a finished event still finds its match.
       and te.start_date >= current_date - 120
       -- To the end of the last month read, and a season ahead for an event that moved.
       and te.start_date <= $2::date + 90`,
    [calendar, lastDate]
  );

  const result = compareLiveCalendar({ calendar, rows, months, editions, today });
  const tooMany = result.changes.length > MAX_LEVEL_CHANGES;
  const write = apply && !tooMany;
  let due: string[] = [];

  if (write) {
    for (const { edition } of result.confirmed) {
      const change = result.changes.find((c) => c.editionId === edition.editionId);
      await pool.query(
        `update tournament_editions
         set level = $2, level_confirmed_on = current_date,
             updated_at = case when level = $2 then updated_at else now() end
         where id::text = $1`,
        [edition.editionId, change ? change.to : edition.level]
      );
    }
    due = await recordLiveCheck({ calendar, complete: result.complete, received: rows.length, shortMonths: result.shortMonths, findings: result.findings });
    if (result.changes.length) {
      try {
        revalidateTag('schedule');
      } catch {
        // revalidateTag can throw outside the cache runtime; safe to swallow.
      }
    }
  }

  // The Telegram text, built here so nothing depends on how the reader words it.
  const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const lines = [
    ...(write ? result.changes.map((c) => `Level fixed: ${c.slug} ${c.startDate}, ${c.from} → ${c.to}`) : []),
    ...due,
    ...(apply && tooMany ? [`${result.changes.length} level changes in one read: looks like a misread, nothing written. Needs a look.`] : []),
  ].map(escape);
  const shown = lines.slice(0, 15);
  if (lines.length > shown.length) shown.push(`…and ${lines.length - shown.length} more (listed again on Monday)`);

  return NextResponse.json({
    ok: !tooMany,
    apply: write,
    calendar,
    received: rows.length,
    confirmed: result.confirmed.length,
    complete: result.complete,
    shortMonths: result.shortMonths,
    changes: result.changes.map(({ editionId: _id, ...c }) => c),
    findings: result.findings.map((f) => f.text),
    unknownLevel: result.unknownLevel,
    message: shown.length ? `<b>TennisCuts calendar</b>\n${shown.join('\n')}` : '',
  });
}
