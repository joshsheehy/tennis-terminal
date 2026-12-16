import { NextRequest, NextResponse } from 'next/server';
import { ingestAllowed } from '@/lib/ingest-auth';
import { saveBreakdowns, type BreakdownItem } from '@/lib/player-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Admin or ingest key (see src/lib/ingest-auth.ts; public at the middleware layer, checked here). Ranking breakdowns read from atptour.com (/en/-/www/rank/breakdown/<id>/<sgl|dbl>/roll) in a real
// browser, posted in chunks:
//   POST {kind, listDate, items:[{id, rank, points, events:[[id,name,date,round,points,dropDate,counts,type], …]}, …]}
export async function POST(request: NextRequest) {
  if (!ingestAllowed(request)) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { kind?: string; listDate?: string; items?: unknown } | null;
  if (!body || (body.kind !== 'singles' && body.kind !== 'doubles') || !/^\d{4}-\d{2}-\d{2}$/.test(body.listDate ?? '') || !Array.isArray(body.items)) {
    return NextResponse.json({ ok: false, error: 'Body must be {kind, listDate: YYYY-MM-DD, items: [{id, rank, points, events}]}' }, { status: 400 });
  }
  if (body.items.length > 600) return NextResponse.json({ ok: false, error: 'Send at most 600 items per request' }, { status: 413 });
  const saved = await saveBreakdowns(body.kind, body.listDate!, body.items as BreakdownItem[]);
  return NextResponse.json({ ok: true, kind: body.kind, listDate: body.listDate, saved });
}
