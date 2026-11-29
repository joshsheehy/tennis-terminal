import { NextRequest, NextResponse } from 'next/server';
import { parseEditionIds } from '@/lib/auth-core';
import { NO_STORE, currentUser, rejectUnsafeWrite, unauthorized } from '@/lib/auth-request';
import { isCurrency, parseAmount } from '@/lib/expenses-core';
import { ROUNDS, prizeShare, type PrizeEvent } from '@/lib/prize-table';
import { loadPrizeTable, removeResult, saveResult } from '@/lib/trip-results';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Public endpoint (allow-listed in src/middleware.ts), signed-in only: the
// player's own result and prize money for one event of a tournament.
//   PUT    <- { editionId, event, round }             amount from the sheet
//   PUT    <- { editionId, event, amount, currency }  typed in
//   DELETE <- { editionId, event }

const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });

async function read(request: NextRequest) {
  const body = ((await request.json().catch(() => null)) as Record<string, unknown> | null) ?? {};
  const [editionId] = parseEditionIds([body.editionId]);
  const event: PrizeEvent | null = body.event === 'singles' || body.event === 'doubles' ? body.event : null;
  return { body, editionId, event };
}

export async function PUT(request: NextRequest) {
  const blocked = rejectUnsafeWrite(request);
  if (blocked) return blocked;
  const user = await currentUser(request);
  if (!user) return unauthorized();
  const { body, editionId, event } = await read(request);
  if (!editionId || !event) return bad('Which tournament and event?');

  let result;
  if (body.amount === undefined) {
    // From the sheet: only the round is taken from the browser, never money.
    const round = ROUNDS.find((r) => r.key === body.round)?.key;
    const table = round ? await loadPrizeTable(editionId) : null;
    const cents = table && round ? prizeShare(table, event, round) : null;
    if (!table || !round || cents === null) return bad('That round has no payout on the sheet.');
    result = { editionId, event, round, amountCents: cents, currency: table.currency, source: 'sheet' as const };
  } else {
    const amountCents = parseAmount(body.amount);
    if (amountCents === null) return bad('Enter an amount, like 910.');
    if (!isCurrency(body.currency)) return bad('Pick a currency.');
    result = { editionId, event, round: null, amountCents, currency: body.currency, source: 'manual' as const };
  }
  if (!(await saveResult(user.id, result))) return bad('That tournament no longer exists.', 404);
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}

export async function DELETE(request: NextRequest) {
  const blocked = rejectUnsafeWrite(request);
  if (blocked) return blocked;
  const user = await currentUser(request);
  if (!user) return unauthorized();
  const { editionId, event } = await read(request);
  if (!editionId || !event) return bad('Which tournament and event?');
  await removeResult(user.id, editionId, event);
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
