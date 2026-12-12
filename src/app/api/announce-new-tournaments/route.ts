import { NextRequest, NextResponse } from 'next/server';
import { SITE_URL } from '@/lib/brand';
import { newTournamentMessage } from '@/lib/new-tournament-message';
import { sendNewTournamentPushes, type NewTournamentPushReport } from '@/lib/send-new-tournament-pushes';
import { hasAnnouncedBefore, markAnnounced, recordBaseline, unannouncedTournaments } from '@/lib/tournament-announcements';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Admin: ATP/Challenger tournaments that have just appeared on the site,
// whichever importer added them, for .github/workflows/tournament-alerts.yml
// to Telegram. The Telegram bot token lives in GitHub's secrets, not
// Railway's, so this only prepares the message; the workflow sends it and
// then confirms, and only confirmed editions are recorded — a failed send is
// retried on the next run rather than lost.
//
//   POST /api/announce-new-tournaments              -> { count, message, editionIds, push }
//   POST /api/announce-new-tournaments?dry=1        -> same, but sends no push (Telegram is the workflow's)
//   POST /api/announce-new-tournaments?confirm=1    <- { editionIds } once sent
//
// The first call ever records everything already listed and returns nothing
// to send.
//
// The same fresh editions are also pushed to the phones that turned on "new
// tournaments added" (src/lib/send-new-tournament-pushes.ts). That happens
// here, not in the workflow, because the APNs keys live on Railway. It is
// deduped per person and edition, so it doesn't depend on the Telegram send
// succeeding or on how many times this is called.

export async function POST(request: NextRequest) {
  if (request.nextUrl.searchParams.get('confirm') === '1') {
    const body = (await request.json().catch(() => null)) as { editionIds?: unknown } | null;
    const ids = Array.isArray(body?.editionIds) ? body.editionIds.filter((id): id is string => typeof id === 'string') : [];
    await markAnnounced(ids);
    return NextResponse.json({ ok: true, recorded: ids.length });
  }

  if (!(await hasAnnouncedBefore())) {
    const recorded = await recordBaseline();
    return NextResponse.json({ ok: true, baseline: true, recorded, count: 0, message: null, editionIds: [] });
  }

  const fresh = await unannouncedTournaments();
  let push: NewTournamentPushReport | { skipped: string };
  if (fresh.length === 0) {
    push = { skipped: 'nothing new' };
  } else {
    // Never let a push problem stop the Telegram message from going out.
    try {
      push = await sendNewTournamentPushes(fresh, {
        dry: request.nextUrl.searchParams.get('dry') === '1',
        today: new Date().toISOString().slice(0, 10),
      });
    } catch (err) {
      push = { skipped: `push failed: ${err instanceof Error ? err.message : 'error'}` };
    }
  }
  return NextResponse.json({
    ok: true,
    count: fresh.length,
    tournaments: fresh.map((t) => `${t.startDate} ${t.level} ${t.name}`),
    message: fresh.length ? newTournamentMessage(fresh, SITE_URL) : null,
    editionIds: fresh.map((t) => t.editionId),
    push,
  });
}
