import { NextRequest, NextResponse } from 'next/server';
import { accountsConfigured, emailAllowed } from '@/lib/ask/access';
import { NO_STORE, currentUser } from '@/lib/auth-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Public endpoint (allow-listed in src/middleware.ts): should this visitor be shown the Ask tab? Answers only yes or
// no, about the signed-in session itself.
export async function GET(request: NextRequest) {
  const user = accountsConfigured() ? await currentUser(request) : null;
  return NextResponse.json({ allowed: emailAllowed(user?.email) }, { headers: NO_STORE });
}
