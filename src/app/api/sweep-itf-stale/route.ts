import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db';
import { ITF_SOURCE, staleSweepVerdict } from '@/lib/itf-calendar';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Hides future ITF men's events that the latest ITF sync did NOT return: a renamed event (the old name's
// row used to stay `held` beside the new one), a dropped one, or one that changed category. The ITF
// calendar is the source of truth for ITF events.
//
// The caller (itf-sync.yml) sends the exact events it just fetched, as slug + season. Anything held in
// the window that is not on that list is stale. (An earlier version compared updated_at with the sync's
// start; other jobs touch updated_at too, so it missed most stale rows.)
//
// A blocked or partial fetch would also look like "lots of rows missing", so the sweep refuses unless
// the list matches at least 80% of what is held in the window (see staleSweepVerdict), and it never
// hides a row that has cuts attached. Dry run unless apply=true.
//
//   POST /api/sweep-itf-stale?apply=true
//   { "from": "2026-12-28", "to": "2027-12-26", "rows": [{ "slug": "itf-m15-monastir-2027-01-04", "year": 2027 }, ...] }

const MAX_ROWS = 4000;

export async function POST(request: NextRequest) {
  const apply = request.nextUrl.searchParams.get('apply') === 'true';
  const body = (await request.json().catch(() => null)) as { from?: unknown; to?: unknown; rows?: unknown } | null;
  const date = /^\d{4}-\d{2}-\d{2}$/;
  const from = String(body?.from ?? '');
  const to = String(body?.to ?? '');
  const list = body?.rows;
  if (!date.test(from) || !date.test(to) || !Array.isArray(list) || list.length === 0 || list.length > MAX_ROWS) {
    return NextResponse.json(
      { ok: false, error: `Required: from, to (YYYY-MM-DD) and rows: [{slug, year}] (1-${MAX_ROWS})` },
      { status: 400 }
    );
  }
  const posted = new Set<string>();
  for (const item of list) {
    const r = item as { slug?: unknown; year?: unknown };
    if (typeof r?.slug !== 'string' || !Number.isInteger(r.year)) {
      return NextResponse.json({ ok: false, error: 'every row needs a string slug and an integer year' }, { status: 400 });
    }
    posted.add(`${r.slug}|${r.year}`);
  }

  // Men's ITF only: the women's calendar is not part of this sync, so its rows would look stale.
  const rows = await pool.query<{ id: string; slug: string; name: string; start_date: string; year: number; cuts: number }>(
    `select te.id, t.slug, t.name, te.start_date::text as start_date, te.year,
            (select count(*)::int from cutoff_snapshots cs where cs.tournament_edition_id = te.id) as cuts
     from tournament_editions te
     join tournaments t on t.id = te.tournament_id
     where te.status = 'held'
       and te.source = $1
       and te.level ilike 'ITF M%'
       and te.start_date >= greatest($2::date, current_date)
       and te.start_date <= $3::date`,
    [ITF_SOURCE, from, to]
  );

  const held = rows.rows.length;
  const stale = rows.rows.filter((r) => !posted.has(`${r.slug}|${r.year}`));
  const refreshed = held - stale.length;
  const verdict = staleSweepVerdict(held, refreshed);
  if (!verdict.ok) {
    return NextResponse.json({ ok: false, refused: true, reason: verdict.reason, held, refreshed, stale: stale.length });
  }

  const hideable = stale.filter((r) => r.cuts === 0);
  const kept = stale.filter((r) => r.cuts > 0);
  let hidden = 0;
  if (apply && hideable.length > 0) {
    const res = await pool.query(
      `update tournament_editions set status = 'not_held', updated_at = now() where id = any($1::uuid[]) and status = 'held'`,
      [hideable.map((r) => r.id)]
    );
    hidden = res.rowCount ?? 0;
  }

  return NextResponse.json({
    ok: true,
    apply,
    held,
    refreshed,
    staleCount: stale.length,
    hidden,
    stale: stale.map((r) => ({ slug: r.slug, name: r.name, year: r.year, start_date: r.start_date, cuts: r.cuts })),
    keptBecauseTheyHaveCuts: kept.map((r) => r.slug),
    message: apply ? `Hid ${hidden} stale ITF editions.` : 'Dry run. Add ?apply=true to hide them.',
  });
}
