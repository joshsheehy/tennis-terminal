import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE, currentUser, rejectUnsafeWrite, unauthorized } from '@/lib/auth-request';
import { setDisplayCurrency } from '@/lib/expenses';
import { isDisplayCurrency } from '@/lib/expenses-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Public endpoint (allow-listed in src/middleware.ts), signed-in only: the
// currency the player wants expense totals in. Body: { currency }.
export async function PUT(request: NextRequest) {
  const blocked = rejectUnsafeWrite(request);
  if (blocked) return blocked;
  const user = await currentUser(request);
  if (!user) return unauthorized();
  const currency = ((await request.json().catch(() => null)) as { currency?: unknown } | null)?.currency;
  if (!isDisplayCurrency(currency)) {
    return NextResponse.json({ ok: false, error: 'Pick a currency.' }, { status: 400 });
  }
  await setDisplayCurrency(user.id, currency);
  return NextResponse.json({ ok: true, currency }, { headers: NO_STORE });
}
