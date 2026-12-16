import { NextRequest, NextResponse } from 'next/server';
import { expandEvent } from '@/lib/players';
import { getBreakdowns } from '@/lib/player-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Public endpoint (allow-listed in src/middleware.ts): GET ?id=<ATP id>. The results behind a player's singles
// and doubles ranking, with the Monday each one drops off.
export async function GET(request: NextRequest) {
  const id = (request.nextUrl.searchParams.get('id') ?? '').trim();
  if (!/^[A-Za-z0-9]{3,6}$/.test(id)) return NextResponse.json({ ok: false, error: 'id must be an ATP player id' }, { status: 400 });
  try {
    const rows = await getBreakdowns(id);
    const out: Record<string, unknown> = {};
    for (const r of rows) out[r.kind] = { listDate: r.listDate, rank: r.rank, points: r.points, events: r.events.map(expandEvent) };
    return NextResponse.json({ ok: true, id: id.toUpperCase(), ...out }, { headers: { 'cache-control': 'public, max-age=300' } });
  } catch (err) {
    console.error('[player-breakdown] failed', err);
    return NextResponse.json({ ok: false, error: 'Could not load the breakdown.' }, { status: 500 });
  }
}
