import { NextRequest, NextResponse } from 'next/server';
import { ingestAllowed } from '@/lib/ingest-auth';
import { saveDirectory, breakdownStatus } from '@/lib/player-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Admin or ingest key (see src/lib/ingest-auth.ts; public at the middleware layer, checked here). ATP ids for the ranked players, read from atptour.com's ranking pages (the PDFs have none).
//   GET                                   — what is stored
//   POST {kind, listDate, players:[{id, slug, rank}, …]}
export async function GET(request: NextRequest) {
  if (!ingestAllowed(request)) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ ok: true, ...(await breakdownStatus()) });
}

export async function POST(request: NextRequest) {
  if (!ingestAllowed(request)) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { kind?: string; listDate?: string; players?: unknown } | null;
  if (!body || (body.kind !== 'singles' && body.kind !== 'doubles') || !/^\d{4}-\d{2}-\d{2}$/.test(body.listDate ?? '') || !Array.isArray(body.players)) {
    return NextResponse.json({ ok: false, error: 'Body must be {kind: singles|doubles, listDate: YYYY-MM-DD, players: [{id, slug, rank}]}' }, { status: 400 });
  }
  const min = body.kind === 'singles' ? 1500 : 2000;
  if (body.players.length < min) {
    return NextResponse.json({ ok: false, error: `Only ${body.players.length} players: a full ${body.kind} directory has at least ${min}` }, { status: 422 });
  }
  const saved = await saveDirectory(body.kind, body.listDate!, body.players as Array<{ id: string; slug: string; rank: number }>);
  return NextResponse.json({ ok: true, kind: body.kind, listDate: body.listDate, saved });
}
