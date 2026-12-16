import type { NextRequest } from 'next/server';
import { timingSafeEqual } from 'node:crypto';

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * The ranking-breakdown pull runs in a real Chrome on the operator's Mac (atptour.com refuses servers), so it
 * cannot use the admin secret. These routes are public at the middleware layer and check here instead:
 *   - X-Ingest-Key: <RANK_INGEST_KEY>   a key that can write only the player directory and breakdowns, nothing else
 *   - or the normal admin secret (X-Admin-Secret / Bearer)
 * With neither variable set the routes refuse everything, except in local development.
 */
export function ingestAllowed(request: NextRequest): boolean {
  if (process.env.NODE_ENV === 'development') return true;
  const ingest = process.env.RANK_INGEST_KEY;
  const suppliedKey = request.headers.get('x-ingest-key');
  if (ingest && ingest.length >= 24 && suppliedKey && same(suppliedKey, ingest)) return true;
  const admin = [process.env.ADMIN_SECRET, process.env.CRON_SECRET].filter((s): s is string => !!s);
  const bearer = request.headers.get('authorization');
  const supplied = request.headers.get('x-admin-secret') ?? (bearer?.toLowerCase().startsWith('bearer ') ? bearer.slice(7).trim() : null);
  return !!supplied && admin.some((s) => same(supplied, s));
}
