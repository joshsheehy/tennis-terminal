import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE, currentUser, rejectUnsafeWrite, unauthorized } from '@/lib/auth-request';
import { sendEmail } from '@/lib/email';
import { expenseReportEmail } from '@/lib/expense-report';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Public endpoint (allow-listed in src/middleware.ts), signed-in only: email a
// season's expenses to the account's own address, never anywhere else.
// Body: { year }. One per account per minute.
const COOLDOWN_MS = 60_000;
const lastSent = new Map<string, number>();

const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

export async function POST(request: NextRequest) {
  const blocked = rejectUnsafeWrite(request);
  if (blocked) return blocked;
  const user = await currentUser(request);
  if (!user) return unauthorized();

  const year = Number(((await request.json().catch(() => null)) as { year?: unknown } | null)?.year);
  if (!Number.isInteger(year)) return fail('Which season?', 400);
  if (Date.now() - (lastSent.get(user.id) ?? 0) < COOLDOWN_MS) {
    return fail('That report was just sent. Try again in a minute.', 429);
  }

  const email = await expenseReportEmail(user.id, year);
  if (!email) return fail(`Nothing logged for ${year}.`, 404);
  lastSent.set(user.id, Date.now());
  const result = await sendEmail({ to: user.email, ...email });
  if (!result.ok) {
    lastSent.delete(user.id);
    console.error(`[expenses/report] ${result.error}`);
    return fail("Couldn't send the email. Try again.", 502);
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
