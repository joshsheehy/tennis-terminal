import { NextRequest, NextResponse } from 'next/server';

// Every /api route is an operator/sync tool that can read or mutate the
// production database, so they all require the admin secret. The exceptions
// are the public coverage snapshot, the alert signup/unsubscribe endpoints
// (anonymous visitors, form POST + email link), and the Telegram webhook —
// Telegram can't supply our ADMIN_SECRET, so it authenticates itself with its
// own secret_token header instead, checked inside that route. See that
// route's header for why it exists as a public endpoint at all.
// The account routes are public at this layer too: each checks the user's own
// session inside the route (Postgres isn't reachable from edge middleware).
const PUBLIC_API_PATHS = new Set([
  '/api/status',
  '/api/subscribe',
  '/api/unsubscribe',
  '/api/preferences',
  '/api/telegram-webhook',
  '/api/auth/request-code',
  '/api/auth/verify',
  '/api/auth/logout',
  '/api/auth/me',
  '/api/saved',
  // Signed-in only (checked in the route): the player's trip expenses.
  '/api/expenses',
  '/api/expenses/report',
  '/api/expenses/currency',
  '/api/results',
  '/api/account',
  // Read-only search over the public schedule (Saved page's Add picker).
  '/api/tournament-search',
  // The list of pages the app keeps for offline use (adds the signed-in person's saved ones).
  '/api/offline-pages',
  // Read-only player lookup and ranking breakdowns, from the public weekly ATP lists.
  '/api/player-search',
  '/api/player-breakdown',
  // Doubles partner finder: signed-out reads show rankings only; every write checks the session in the route.
  // (/api/partners/admin is deliberately not listed, so it needs the admin secret.)
  '/api/partners',
  // Ranking-breakdown ingest from the operator's browser: each route checks the admin secret or RANK_INGEST_KEY itself.
  '/api/player-directory',
  '/api/rank-breakdowns',
  // The app's push + alert settings, checked in each route: signed in, or
  // (push only) signed out with the phone's APNs token as its proof.
  '/api/push/register',
  '/api/push/unregister',
  '/api/push/test',
  '/api/push/prefs',
  '/api/alerts/prefs',
  // Link-preview image for shared schedules (read-only, public data).
  '/api/og/schedule',
  // The AI assistant and its connector. Each route does its own check (allowed account, access code, or connector
  // token) and answers 404 unless it has been configured.
  '/api/ask',
  '/api/ask/access',
  '/api/mcp',
]);

// The secret can be supplied three ways so both automation and a human in a
// browser address bar can authenticate:
//   - X-Admin-Secret: <secret>        (GitHub Actions workflows)
//   - Authorization: Bearer <secret>  (cron schedulers)
//   - ?key=<secret>                   (manual operator calls from the browser)
function suppliedSecret(request: NextRequest): string | null {
  const header = request.headers.get('x-admin-secret');
  if (header) return header;
  const bearer = request.headers.get('authorization');
  if (bearer?.toLowerCase().startsWith('bearer ')) return bearer.slice(7).trim();
  return request.nextUrl.searchParams.get('key');
}

export function middleware(request: NextRequest) {
  if (PUBLIC_API_PATHS.has(request.nextUrl.pathname)) return NextResponse.next();

  // Local development stays friction-free; production fails closed below.
  if (process.env.NODE_ENV === 'development') return NextResponse.next();

  const validSecrets = [process.env.ADMIN_SECRET, process.env.CRON_SECRET].filter(
    (s): s is string => typeof s === 'string' && s.length > 0
  );

  if (validSecrets.length === 0) {
    return NextResponse.json(
      {
        ok: false,
        error:
          'Admin API is locked: no ADMIN_SECRET is configured on the server. ' +
          'Set the ADMIN_SECRET environment variable, then pass it as an ' +
          'X-Admin-Secret header, an Authorization: Bearer token, or a ?key= query parameter.',
      },
      { status: 503 }
    );
  }

  const supplied = suppliedSecret(request);
  if (supplied && validSecrets.includes(supplied)) return NextResponse.next();

  return NextResponse.json(
    {
      ok: false,
      error:
        'Unauthorized. Pass the admin secret as an X-Admin-Secret header, ' +
        'an Authorization: Bearer token, or a ?key= query parameter.',
    },
    { status: 401 }
  );
}

export const config = {
  matcher: '/api/:path*',
};
