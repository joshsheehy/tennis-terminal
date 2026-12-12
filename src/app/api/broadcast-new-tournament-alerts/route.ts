import { NextRequest, NextResponse } from 'next/server';
import { broadcastEmailToNoPhoneAccounts, broadcastNewTournamentAlerts } from '@/lib/broadcast-new-tournament-alerts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Admin, one-time: switch "new ATP & Challenger tournaments added" on for
// everyone who already has push on, and tell them new tournaments are listed
// (see src/lib/broadcast-new-tournament-alerts.ts). Dry run by default; it
// only sends with ?send=1. Safe to run again: each person is told once.
//
//   POST /api/broadcast-new-tournament-alerts            -> counts, sends nothing
//   POST /api/broadcast-new-tournament-alerts?send=1     -> sends
//   POST /api/broadcast-new-tournament-alerts?channel=email[&send=1]
//        -> the same news by email, to accounts with no phone who are still
//           subscribed to email alerts (never to anyone who unsubscribed)

export async function POST(request: NextRequest) {
  const send = request.nextUrl.searchParams.get('send') === '1';
  try {
    const email = request.nextUrl.searchParams.get('channel') === 'email';
    return NextResponse.json({
      ok: true,
      ...(email ? await broadcastEmailToNoPhoneAccounts({ send }) : await broadcastNewTournamentAlerts({ send })),
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : 'error' }, { status: 500 });
  }
}
