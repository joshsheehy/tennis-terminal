import { NextRequest, NextResponse } from 'next/server';
import { ingestAllowed } from '@/lib/ingest-auth';
import { carryBreakdowns, pullPlan, saveBreakdowns, type BreakdownItem } from '@/lib/player-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Admin or ingest key (see src/lib/ingest-auth.ts; public at the middleware layer, checked here). Ranking breakdowns read from atptour.com (/en/-/www/rank/breakdown/<id>/<sgl|dbl>/roll) in a real
// browser, posted in chunks:
//   GET                                   — what the next pull has to do (see pullPlan)
//   POST {kind, listDate, items:[{id, rank, points, events:[[id,name,date,round,points,dropDate,counts,type], …]}, …]}
//   POST {kind, listDate, carry:[{id, rank}, …]}   — unchanged players: copy last week's results forward
export async function GET(request: NextRequest) {
  if (!ingestAllowed(request)) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ ok: true, ...(await pullPlan()) });
}

export async function POST(request: NextRequest) {
  if (!ingestAllowed(request)) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { kind?: string; listDate?: string; items?: unknown; carry?: unknown } | null;
  if (body && (body.kind === 'singles' || body.kind === 'doubles') && /^\d{4}-\d{2}-\d{2}$/.test(body.listDate ?? '') && Array.isArray(body.carry)) {
    if (body.carry.length > 5000) return NextResponse.json({ ok: false, error: 'Too many to carry' }, { status: 413 });
    const carried = await carryBreakdowns(body.kind, body.listDate!, body.carry as Array<{ id: string; rank: number | null }>);
    return NextResponse.json({ ok: true, kind: body.kind, listDate: body.listDate, carried });
  }
  if (!body || (body.kind !== 'singles' && body.kind !== 'doubles') || !/^\d{4}-\d{2}-\d{2}$/.test(body.listDate ?? '') || !Array.isArray(body.items)) {
    return NextResponse.json({ ok: false, error: 'Body must be {kind, listDate: YYYY-MM-DD, items: [{id, rank, points, events}]}' }, { status: 400 });
  }
  if (body.items.length > 600) return NextResponse.json({ ok: false, error: 'Send at most 600 items per request' }, { status: 413 });
  const saved = await saveBreakdowns(body.kind, body.listDate!, body.items as BreakdownItem[]);
  return NextResponse.json({ ok: true, kind: body.kind, listDate: body.listDate, saved });
}
