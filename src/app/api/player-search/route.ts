import { NextRequest, NextResponse } from 'next/server';
import { matchesKey, searchPlayers } from '@/lib/players';
import { getPlayerIndex } from '@/lib/player-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Public endpoint (allow-listed in src/middleware.ts): GET ?q=<name>. Reads the weekly ATP ranking lists the
// site already stores, so a player can pick themselves instead of typing a ranking.
export async function GET(request: NextRequest) {
  try {
    const { index, listDate } = await getPlayerIndex();
    // ?keys=a,b looks up people already picked (their rank moves every Monday); ?q= searches by name.
    const keys = (request.nextUrl.searchParams.get('keys') ?? '').split(',').map((k) => k.trim()).filter(Boolean).slice(0, 4);
    const results = keys.length
      ? index.filter((p) => keys.some((k) => matchesKey(p, k)))
      : searchPlayers(index, request.nextUrl.searchParams.get('q') ?? '');
    return NextResponse.json({ ok: true, listDate, results }, { headers: { 'cache-control': 'public, max-age=60' } });
  } catch (err) {
    console.error('[player-search] failed', err);
    return NextResponse.json({ ok: false, error: 'Search failed. Please try again.' }, { status: 500 });
  }
}
