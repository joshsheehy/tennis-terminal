import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE, currentUser, rejectUnsafeWrite, unauthorized } from '@/lib/auth-request';
import * as partners from '@/lib/partners';
import { isSide } from '@/lib/partners-core';
import { notifyReport, notifyUser } from '@/lib/partners-notify';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Public endpoint (allow-listed in src/middleware.ts). Anyone may read the board (signed out: rankings only,
// no names). Every write needs a signed-in account. ?count=1 is the badge on the Find partner button.

export async function GET(request: NextRequest) {
  const user = await currentUser(request);
  const params = request.nextUrl.searchParams;
  if (params.has('count')) {
    return NextResponse.json({ ok: true, count: user ? await partners.pendingCount(user.id) : 0 }, { headers: NO_STORE });
  }
  const week = params.get('week');
  const board = await partners.getBoard(user, week && /^\d{4}-\d{2}-\d{2}$/.test(week) ? week : null);
  return NextResponse.json({ ok: true, board }, { headers: NO_STORE });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const weekLabel = (week: string) =>
  new Date(`${week}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export async function POST(request: NextRequest) {
  const blocked = rejectUnsafeWrite(request);
  if (blocked) return blocked;
  const user = await currentUser(request);
  if (!user) return unauthorized();

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const text = (key: string) => (typeof body?.[key] === 'string' ? (body[key] as string) : '');
  const uuid = (key: string) => {
    if (!UUID.test(text(key))) throw new partners.PartnerError('Something went wrong. Reload and try again.');
    return text(key);
  };
  const week = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text('week'))) throw new partners.PartnerError('Pick a week.');
    return text('week');
  };

  try {
    switch (text('action')) {
      case 'claim':
        await partners.claimPlayer(user.id, text('key').slice(0, 120));
        break;
      case 'release':
        await partners.releaseClaim(user.id);
        break;
      case 'post': {
        const ids = Array.isArray(body?.eventIds) ? (body.eventIds as unknown[]).filter((v): v is string => typeof v === 'string' && UUID.test(v)) : [];
        const side = body?.side;
        await partners.createPost(user.id, week(), ids.slice(0, 20), isSide(side) ? side : 'either');
        break;
      }
      case 'remove':
        await partners.removePost(user.id, week());
        break;
      case 'ask': {
        const asked = await partners.ask(user.id, week(), uuid('userId'));
        if (asked) await notifyUser(asked.notify, `${asked.from} wants to play doubles`, `${asked.from} asked to be your partner for the week of ${weekLabel(week())}.`);
        break;
      }
      case 'cancelAsk':
        await partners.cancelAsk(user.id, week(), uuid('userId'));
        break;
      case 'accept': {
        const pair = await partners.accept(user.id, uuid('requestId'));
        await notifyUser(pair.notify, `${pair.from} said yes`, `You're playing with ${pair.from} the week of ${weekLabel(pair.week)}.`);
        break;
      }
      case 'decline':
        await partners.decline(user.id, uuid('requestId'));
        break;
      case 'unpair': {
        const gone = await partners.unpair(user.id, week());
        if (gone) await notifyUser(gone.notify, `${gone.from} cancelled`, `${gone.from} cancelled your pairing for the week of ${weekLabel(gone.week)}.`);
        break;
      }
      case 'block': {
        const target = uuid('userId');
        const ended = await partners.block(user.id, target);
        for (const w of ended?.weeks ?? []) {
          await notifyUser(target, `${ended!.from} cancelled`, `${ended!.from} cancelled your pairing for the week of ${weekLabel(w)}.`);
        }
        break;
      }
      case 'report': {
        const reason = text('reason') === 'abuse' ? 'abuse' : 'not_them';
        const target = text('userId') ? { userId: uuid('userId') } : { playerKey: text('key').slice(0, 120) };
        const filed = await partners.report(user.id, target, reason);
        if (filed) await notifyReport(filed.name, reason, user.email, partners.adminEmails());
        break;
      }
      case 'removePlayer':
        if (!partners.isPartnerAdmin(user.email)) return NextResponse.json({ ok: false, error: 'Not allowed.' }, { status: 403 });
        await partners.removePlayer(uuid('userId'));
        break;
      default:
        return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 });
    }
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof partners.PartnerError) {
      return NextResponse.json({ ok: false, error: error.message, code: error.code }, { status: 400 });
    }
    console.error('[partners] action failed', error);
    return NextResponse.json({ ok: false, error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
