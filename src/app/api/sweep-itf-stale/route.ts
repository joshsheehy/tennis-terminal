import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db';
import { ITF_SOURCE, staleSweepVerdict } from '@/lib/itf-calendar';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Hides future ITF men's events that the latest ITF sync did NOT return: a renamed event (the old name's
// row used to stay `held` beside the new one), a dropped one, or one that changed category. The ITF
// calendar is the source of truth for ITF events.
//
// "Not returned" means its updated_at is older than `since` (the start of the sync run; every row the
// sync sees is touched). A blocked or partial fetch looks identical, so the sweep refuses unless most of
// the window was refreshed (see staleSweepVerdict), and it never hides a row that has cuts attached.
//
//   GET /api/sweep-itf-stale?from=2026-12-01&to=2027-12-31&since=2026-12-01T07:30:00Z            dry run
//   GET /api/sweep-itf-stale?from=...&to=...&since=...&apply=true

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const since = params.get('since') ?? '';
  const apply = params.get('apply') === 'true';
  const date = /^\d{4}-\d{2}-\d{2}$/;
  if (!date.test(from) || !date.test(to) || Number.isNaN(Date.parse(since))) {
    return NextResponse.json({ ok: false, error: 'Required: from, to (YYYY-MM-DD) and since (ISO timestamp)' }, { status: 400 });
  }
  // A sync that finished in the future, or one that is hours old, is not the sync this is meant to follow.
  const sinceMs = Date.parse(since);
  if (sinceMs > Date.now() || Date.now() - sinceMs > 36 * 3600 * 1000) {
    return NextResponse.json({ ok: false, error: '`since` must be within the last 36 hours' }, { status: 400 });
  }

  // Men's ITF only: the women's calendar is not part of this sync, so its rows would look stale.
  const rows = await pool.query<{ id: string; slug: string; name: string; start_date: string; year: number; refreshed: boolean; cuts: number }>(
    `select te.id, t.slug, t.name, te.start_date::text as start_date, te.year,
            (te.updated_at >= $4::timestamptz) as refreshed,
            (select count(*)::int from cutoff_snapshots cs where cs.tournament_edition_id = te.id) as cuts
     from tournament_editions te
     join tournaments t on t.id = te.tournament_id
     where te.status = 'held'
       and te.source = $1
       and te.level ilike 'ITF M%'
       and te.start_date >= greatest($2::date, current_date)
       and te.start_date <= $3::date`,
    [ITF_SOURCE, from, to, since]
  );

  const held = rows.rows.length;
  const refreshed = rows.rows.filter((r) => r.refreshed).length;
  const stale = rows.rows.filter((r) => !r.refreshed);
  const verdict = staleSweepVerdict(held, refreshed);
  const hideable = stale.filter((r) => r.cuts === 0);
  const kept = stale.filter((r) => r.cuts > 0);

  if (!verdict.ok) {
    return NextResponse.json({ ok: false, refused: true, reason: verdict.reason, held, refreshed, stale: stale.length });
  }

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
    message: apply ? `Hid ${hidden} stale ITF editions.` : 'Dry run. Append &apply=true to hide them.',
  });
}
