import { NextRequest, NextResponse } from 'next/server';
import { adminList, removePlayer } from '@/lib/partners';
import { notifyCancelled } from '@/lib/partners-notify';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Operator tool behind the middleware admin-secret gate. GET lists everyone signed up for partner search, most
// reported first. POST ?userId= removes one: a dry run unless ?apply=true.
export async function GET() {
  return NextResponse.json({ ok: true, players: await adminList() });
}

export async function POST(request: NextRequest) {
  const userId = request.nextUrl.searchParams.get('userId');
  const player = (await adminList()).find((p) => p.userId === userId);
  if (!player) return NextResponse.json({ ok: false, error: 'No such player.' }, { status: 404 });
  const apply = request.nextUrl.searchParams.get('apply') === 'true';
  if (apply) await notifyCancelled(await removePlayer(player.userId));
  return NextResponse.json({ ok: true, applied: apply, removed: player.name });
}
