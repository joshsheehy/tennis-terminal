import { NextRequest, NextResponse } from 'next/server';
import { broadcastNewTournamentAlerts } from '@/lib/broadcast-new-tournament-alerts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Admin, one-time: switch "new ATP & Challenger tournaments added" on for
// everyone who already has push on, and tell them new tournaments are listed
// (see src/lib/broadcast-new-tournament-alerts.ts). Dry run by default; it
// only sends with ?send=1. Safe to run again: each person is told once.
//
//   POST /api/broadcast-new-tournament-alerts            -> counts, sends nothing
//   POST /api/broadcast-new-tournament-alerts?send=1     -> sends

export async function POST(request: NextRequest) {
  const send = request.nextUrl.searchParams.get('send') === '1';
  try {
    return NextResponse.json({ ok: true, ...(await broadcastNewTournamentAlerts({ send })) });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : 'error' }, { status: 500 });
  }
}
