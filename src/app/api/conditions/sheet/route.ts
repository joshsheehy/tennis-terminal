import { NextRequest, NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import { parseSheetConditions } from '@/lib/conditions';
import { captureSheet } from '@/lib/detail-sheet-capture';
import { CONDITIONS_CACHE_TAG, archiveSheet, clearSheet, conditionsCoverage, saveSheet, sheetIsForAnotherWeek, sheetTargets, sheetsForAnotherWeek, sheetsNamingAnotherCity } from '@/lib/edition-conditions';
import { LATEST_SEASON } from '@/lib/seasons';
import { extractRowText } from '@/lib/pdf-row-text';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Admin: the ball from ProTennisLive detail sheets, and everything else on
// them into the detail_sheet_snapshots archive.
// protennislive.com rate-limits Railway, so a GitHub runner does the
// downloading (.github/workflows/conditions-sync.yml) — the same split as
// cut-sync.yml and /api/import-pdf-direct.
//
//   GET  /api/conditions/sheet?weeks=6&limit=25[&recheck=1][&season=2026]  -> sheets to fetch
//   POST /api/conditions/sheet?editionId=…&url=…  <- the PDF bytes
//   GET  /api/conditions/sheet?clear=<editionId>   -> forget a wrong event's sheet

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const clear = params.get('clear');
  if (clear) {
    if (!/^[0-9a-f-]{36}$/i.test(clear)) return NextResponse.json({ ok: false, error: 'clear needs an editionId' }, { status: 400 });
    const cleared = await clearSheet(clear);
    revalidateTag(CONDITIONS_CACHE_TAG);
    return NextResponse.json({ ok: true, cleared });
  }
  const weeks = Math.min(26, Math.max(1, Number(params.get('weeks') ?? 6)));
  const limit = Math.min(100, Math.max(1, Number(params.get('limit') ?? 25)));
  const season = Number(params.get('season')) || null;
  const { targets, missingCode } = await sheetTargets(weeks, limit, params.get('recheck') === '1', season);
  return NextResponse.json({ ok: true, weeks, count: targets.length, targets, missingCode, coverage: await conditionsCoverage(season ?? LATEST_SEASON), wrongCity: await sheetsNamingAnotherCity(season ?? LATEST_SEASON), wrongWeek: await sheetsForAnotherWeek(season ?? LATEST_SEASON) });
}

export async function POST(request: NextRequest) {
  const editionId = request.nextUrl.searchParams.get('editionId');
  const url = request.nextUrl.searchParams.get('url');
  if (!editionId || !/^[0-9a-f-]{36}$/i.test(editionId)) {
    return NextResponse.json({ ok: false, error: 'editionId (uuid) is required' }, { status: 400 });
  }
  const buffer = Buffer.from(await request.arrayBuffer());
  if (buffer.length === 0) return NextResponse.json({ ok: false, error: 'Empty body' }, { status: 400 });

  // The ~2.6 KB "Tournament Information Not Yet Available" placeholder parses
  // to all-null, which still records the check so the edition is retried later.
  let rowText;
  try {
    rowText = await extractRowText(buffer);
  } catch (error) {
    return NextResponse.json({ ok: false, error: `Not a readable PDF: ${error instanceof Error ? error.message : error}` }, { status: 422 });
  }
  // Another week's sheet records the check but nothing it says.
  const otherWeek = await sheetIsForAnotherWeek(editionId, rowText);
  const sheet = otherWeek ? { surface: null, ball: null } : parseSheetConditions(rowText);
  await saveSheet(editionId, sheet, url);
  if (otherWeek) return NextResponse.json({ ok: true, editionId, bytes: buffer.length, ...sheet, otherWeek });
  // Everything else on the sheet goes to the archive (a new row only when it changed).
  const capture = captureSheet(rowText);
  const archived = await archiveSheet(editionId, url, rowText, capture);
  revalidateTag(CONDITIONS_CACHE_TAG);
  return NextResponse.json({
    ok: true,
    editionId,
    bytes: buffer.length,
    ...sheet,
    archived,
    fields: Object.keys(capture.fields).length,
    contacts: capture.contacts.length,
  });
}
