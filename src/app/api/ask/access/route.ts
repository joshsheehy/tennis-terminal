import { NextRequest, NextResponse } from 'next/server';
import { accountAudience, accountsActive } from '@/lib/ask/access';
import { NO_STORE, currentUser } from '@/lib/auth-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Public endpoint (allow-listed in src/middleware.ts): should this visitor be shown the Ask tab, and is it the
// owner's full version? Answers only yes or no, about the signed-in session itself.
export async function GET(request: NextRequest) {
  const user = accountsActive() ? await currentUser(request) : null;
  const audience = accountAudience(user?.email);
  return NextResponse.json({ allowed: audience !== null, owner: audience === 'owner' }, { headers: NO_STORE });
}
