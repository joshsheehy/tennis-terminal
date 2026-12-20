import { NextRequest, NextResponse } from 'next/server';
import { listSavedEditionIds } from '@/lib/accounts';
import { NO_STORE, currentUser } from '@/lib/auth-request';
import { getEditionsWithCutoffsByIds, getScheduleForYear } from '@/lib/db';
import { offlinePagePaths, type OfflineEdition } from '@/lib/offline-pages';
import { CURRENT_SEASON, isAvailableSeason } from '@/lib/seasons';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// node-postgres hands `date` columns back as a Date at local midnight despite
// the string type, so read the calendar day back out of whichever we got.
function isoDay(value: string | Date): string {
  if (value instanceof Date) {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  return String(value).slice(0, 10);
}

function toEdition(e: { slug: string; year: number; level: string; start_date?: string | Date | null }): OfflineEdition[] {
  return e.start_date ? [{ slug: e.slug, year: e.year, level: e.level, start: isoDay(e.start_date) }] : [];
}

// Public endpoint (allow-listed in src/middleware.ts): the pages the app should
// keep on the phone. Signed in, that includes the person's own saved ones.
export async function GET(request: NextRequest) {
  const user = await currentUser(request);
  const seasons = [CURRENT_SEASON, CURRENT_SEASON + 1].filter(isAvailableSeason);
  const [schedules, savedRows] = await Promise.all([
    Promise.all(seasons.map((year) => getScheduleForYear(year))),
    user ? listSavedEditionIds(user.id).then(getEditionsWithCutoffsByIds) : Promise.resolve([]),
  ]);
  const pages = offlinePagePaths({
    today: new Date().toISOString().slice(0, 10),
    currentSeason: CURRENT_SEASON,
    seasons,
    schedule: schedules.flat().flatMap(toEdition),
    saved: savedRows.flatMap(({ edition }) => toEdition(edition)),
    signedIn: Boolean(user),
  });
  return NextResponse.json({ ok: true, signedIn: Boolean(user), pages }, { headers: NO_STORE });
}
