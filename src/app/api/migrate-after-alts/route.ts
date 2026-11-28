import { NextRequest, NextResponse } from 'next/server';
import { ensureByesColumn, pool } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// One-off: moves computed "after alts" values out of last_alternate_rank, which the schedule and planning
// tools read as an event's real cut, into after_alt_rank, which is only displayed. A computed value is one
// that equals alt_lowest_rank; a hand-sourced real cut has no alt_lowest_rank and is left where it is.
//
//   GET /api/migrate-after-alts             — dry run
//   GET /api/migrate-after-alts?apply=true

const COMPUTED = 'last_alternate_rank is not null and last_alternate_rank = alt_lowest_rank';

export async function GET(request: NextRequest) {
  const apply = request.nextUrl.searchParams.get('apply') === 'true';
  await ensureByesColumn();
  const count = async (where: string) =>
    Number((await pool.query<{ n: string }>(`select count(*) as n from cutoff_snapshots where ${where}`)).rows[0].n);

  const toMove = await count(COMPUTED);
  const kept = await pool.query(
    `select t.slug, te.year, cs.event_type as event, cs.draw_type as draw,
            cs.last_direct_acceptance_rank as direct, cs.last_alternate_rank as real, cs.alt_lowest_rank as lowest
     from cutoff_snapshots cs
     join tournament_editions te on te.id = cs.tournament_edition_id
     join tournaments t on t.id = te.tournament_id
     where cs.last_alternate_rank is not null and cs.last_alternate_rank is distinct from cs.alt_lowest_rank
     order by te.year, t.slug`
  );
  let moved = 0;
  if (apply) {
    const result = await pool.query(
      `update cutoff_snapshots set after_alt_rank = last_alternate_rank, last_alternate_rank = null,
              updated_at = now()
       where ${COMPUTED}`
    );
    moved = result.rowCount ?? 0;
  }
  return NextResponse.json({
    ok: true,
    apply,
    computedValuesToMove: toMove,
    moved,
    remainingComputed: await count(COMPUTED),
    afterAltValues: await count('after_alt_rank is not null'),
    keptAsRealCut: kept.rows.length,
    kept: kept.rows.slice(0, 40),
  });
}
