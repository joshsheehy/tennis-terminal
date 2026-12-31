import { isAvailableSeason, AVAILABLE_SEASONS } from '@/lib/seasons';
import { revalidateTag } from 'next/cache';
import { NextRequest, NextResponse } from 'next/server';
import { pool, ensureByesColumn, editionLevel } from '@/lib/db';
import { fetchAndParseOfficialPdfCutoff, isRealDrawSheet, isUpstreamRefused } from '@/lib/cutoff-pdf-parser';
import { ALL_EDITIONS } from '@/lib/tournament-data';
import { PTL_CODE_OVERRIDES, ptlCodeForYear } from '@/lib/ptl-code-overrides';
import { ANOMALY_TAG, checkRankAnomaly } from '@/lib/cutoff-anomaly';

function getLevelForSlug(slug: string): string | null {
  let bestLevel: string | null = null;
  let bestYear = -Infinity;
  for (const entry of ALL_EDITIONS) {
    if (entry.tournament.slug !== slug) continue;
    if (entry.edition.year > bestYear) {
      bestYear = entry.edition.year;
      bestLevel = entry.edition.level;
    }
  }
  return bestLevel;
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type EventType = 'singles' | 'doubles';
type DrawType = 'main' | 'qualifying';

type PdfImportTarget = {
  slug: string;
  year: number;
  event_type: EventType;
  draw_type: DrawType;
  pdf_url_candidates: string[];
};

type OfficialPdfSource = {
  slug: string;
  year: number;
  code: string;
  level: 'atp_250' | 'atp_500' | 'atp_1000' | 'challenger';
  has_doubles_qualifying: boolean;
};

type EditionTemplate = {
  tournament_id: string;
  week: number | null;
  start_date: string | Date | null;
  end_date: string | Date | null;
  level: string;
  surface: string;
  indoor: boolean | null;
  source: string;
  source_url: string | null;
};

async function getEditionSlugsForYear(year: number) {
  const result = await pool.query<{ slug: string; level: string; start_date: Date | string | null }>(
    `
    select t.slug, te.level, te.start_date
    from tournament_editions te
    join tournaments t on t.id = te.tournament_id
    where te.year = $1
      and te.status = 'held'
      and te.level not ilike 'ITF%'
      and (te.start_date is null or te.start_date <= current_date)
    `,
    [year]
  );

  return result.rows;
}

// Day-of-year ordinal for a date, used only to rank targets against each other.
// Month/day is enough: every source in one sweep is the same season, and the
// static catalogue's dates come from a neighbouring year whose calendar slot is
// the same week.
function startOrdinal(raw: string | Date | null | undefined): number {
  if (!raw) return -1;
  const iso = raw instanceof Date
    ? `${raw.getUTCFullYear()}-${String(raw.getUTCMonth() + 1).padStart(2, '0')}-${String(raw.getUTCDate()).padStart(2, '0')}`
    : String(raw);
  const parts = iso.split('-').map(Number);
  if (parts.length < 3 || parts.slice(1).some(Number.isNaN)) return -1;
  return parts[1] * 100 + parts[2];
}

// Extracts PTL codes from stored source URLs and existing cutoff source notes
// for editions of the requested year. Covers tournaments that are in the DB
// but have no entry in the static ALL_EDITIONS catalogue, including historical
// 2024/2025 editions that already have one PDF imported and can now be reused
// to fill the missing draws.
async function getCodesFromEditionSourceUrls(year: number): Promise<Map<string, string>> {
  // Look back over previous seasons, not just this one.
  //
  // A ProTennisLive code belongs to the tournament and does not change from
  // year to year — Szczecin is 448 every season. Searching only the requested
  // year meant a new edition could recover a code only from its own row, and
  // an edition with no cut yet has nothing to recover it from. That is exactly
  // the edition we are trying to import, so the lookup failed precisely where
  // it was needed: 108 of the 2026 editions were skipped as "no code" while
  // their PDFs sat published and reachable under a code the previous season's
  // cut snapshot already recorded.
  //
  // Ordered newest first so a tournament that genuinely changed code keeps its
  // most recent one.
  const result = await pool.query<{ slug: string; source_url: string | null; source_notes: string | null }>(
    `
    select t.slug, te.source_url, cs.source_notes
    from tournament_editions te
    join tournaments t on t.id = te.tournament_id
    left join cutoff_snapshots cs on cs.tournament_edition_id = te.id
    where te.year between $1 - 4 and $1
      and te.status = 'held'
      and te.level not ilike 'ITF%'
    order by te.year desc
    `,
    [year]
  );

  const ATP_ARCHIVE = /\/archive\/[^/]+\/(\d+)\/\d{4}\/results/i;
  const PROTENNISLIVE = /\/posting\/\d+\/(\d+)\//;

  const codeBySlug = new Map<string, string>();
  for (const row of result.rows) {
    if (codeBySlug.has(row.slug)) continue;
    for (const candidate of [row.source_url, row.source_notes]) {
      if (!candidate) continue;
      const match = candidate.match(ATP_ARCHIVE) ?? candidate.match(PROTENNISLIVE);
      if (match?.[1]) {
        codeBySlug.set(row.slug, match[1]);
        break;
      }
    }
  }

  // Last resort: hand-confirmed codes for tournaments appearing for the first
  // time, which by definition have no earlier row to recover from. Every
  // automatic route to those is closed — probing is rate-limited into
  // uselessness, atptour.com refuses every address we have, and the calendar
  // PDF carries no codes — so they are recorded once and reused forever. See
  // ptl-code-overrides.ts. Lowest priority: anything the database knows wins,
  // because that reflects what the event actually posted under.
  for (const [slug, override] of Object.entries(PTL_CODE_OVERRIDES)) {
    if (!codeBySlug.has(slug)) codeBySlug.set(slug, override.code);
  }
  return codeBySlug;
}

function normalizeLevel(level: string): OfficialPdfSource['level'] | null {
  if (level === 'ATP 250') return 'atp_250';
  if (level === 'ATP 500') return 'atp_500';
  if (level === 'ATP 1000') return 'atp_1000';
  if (level.startsWith('Challenger')) return 'challenger';
  return null;
}

function getRequestedYear(request: NextRequest) {
  const yearParam = request.nextUrl.searchParams.get('year');
  const year = yearParam ? Number(yearParam) : new Date().getUTCFullYear();

  if (!isAvailableSeason(year)) {
    throw new Error(`year must be one of ${AVAILABLE_SEASONS.join(', ')}`);
  }

  return year;
}

function shiftDateToYear(rawDate: string | Date | null, year: number) {
  if (!rawDate) return null;

  // pg returns PostgreSQL date columns as Date objects; handle both
  const iso = rawDate instanceof Date
    ? `${rawDate.getUTCFullYear()}-${String(rawDate.getUTCMonth() + 1).padStart(2, '0')}-${String(rawDate.getUTCDate()).padStart(2, '0')}`
    : String(rawDate);

  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;

  const [, month, day] = parts;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const ATP_TOUR_LEVELS: OfficialPdfSource['level'][] = ['atp_250', 'atp_500', 'atp_1000'];

function buildOfficialPdfSources(
  year: number,
  atpOnly: boolean,
  dbFallbackCodes: Map<string, string> = new Map(),
  startDateBySlug: Map<string, string | Date | null> = new Map()
): OfficialPdfSource[] {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // Pick the most recent edition per slug that has a code — codes are stable across years
  // so we don't need to restrict to any single year when building the lookup.
  const bySlug = new Map<string, (typeof ALL_EDITIONS)[0]>();
  for (const entry of ALL_EDITIONS) {
    if (!entry.edition.protennislive_code) continue;
    const existing = bySlug.get(entry.tournament.slug);
    if (!existing || entry.edition.year > existing.edition.year) {
      bySlug.set(entry.tournament.slug, entry);
    }
  }

  const sources: OfficialPdfSource[] = Array.from(bySlug.values())
    // When the canonical edition year matches the import year, the start_date is accurate —
    // skip tournaments that haven't started yet. For historical years the canonical entry
    // is always from a later year so this check doesn't apply.
    .filter((entry) => {
      if (entry.edition.year === year && entry.edition.start_date) {
        return new Date(entry.edition.start_date) <= today;
      }
      return true;
    })
    .map((entry) => ({
      slug: entry.tournament.slug,
      year,
      code: ptlCodeForYear(entry.tournament.slug, entry.edition.protennislive_code as string, year),
      level: normalizeLevel(entry.edition.level) as OfficialPdfSource['level'],
      has_doubles_qualifying: entry.edition.has_doubles_qualifying,
    }))
    .filter((entry) => Boolean(entry.level))
    .filter((entry) => !atpOnly || ATP_TOUR_LEVELS.includes(entry.level));

  // Add DB-sourced codes for slugs that have no static entry at all.
  // These are assumed challenger level with no doubles qualifying.
  const staticSlugs = new Set(sources.map((s) => s.slug));
  for (const [slug, code] of dbFallbackCodes) {
    if (staticSlugs.has(slug)) continue;
    if (atpOnly) continue;
    sources.push({ slug, year, code, level: 'challenger', has_doubles_qualifying: false });
  }

  // Most recently started event first.
  //
  // A sweep is bounded on both ends — 25 seconds inside the request, a page
  // ceiling and a wall-clock budget in the nightly workflow — so it routinely
  // stops before it reaches the end of the list. Whatever sits past that point
  // waits for the next run. Ordering by catalogue position made that cut fall
  // in an arbitrary place, which is how last week's tournaments could sit
  // without a cut while the same sweep re-imported events from March that had
  // not changed in months.
  //
  // Sorted this way the sweep always spends its budget on the events that just
  // finished, and the backlog is what gets deferred. Pagination still walks the
  // whole season, so nothing is dropped — only reordered.
  // An event that has not been played yet has no cut to collect, so it sorts
  // behind every event that has — otherwise a week-42 tournament whose only
  // known date comes from last season's catalogue row would outrank the ones
  // that finished on Sunday. startDateBySlug holds only editions of this season
  // that have already started, so membership in it is the test.
  const ordinalFor = (slug: string) => startOrdinal(startDateBySlug.get(slug));
  return sources.sort((a, b) => {
    const left = ordinalFor(a.slug);
    const right = ordinalFor(b.slug);
    if (left >= 0 && right >= 0) return right - left || a.slug.localeCompare(b.slug);
    if (left >= 0) return -1;
    if (right >= 0) return 1;
    return a.slug.localeCompare(b.slug);
  });
}

function buildPdfImportTargets(sources: OfficialPdfSource[]): PdfImportTarget[] {
  return sources.flatMap((source) => {
    const baseUrl = `https://www.protennislive.com/posting/${source.year}/${source.code}`;
    const targets: PdfImportTarget[] = [
      {
        slug: source.slug,
        year: source.year,
        event_type: 'singles',
        draw_type: 'main',
        pdf_url_candidates: [`${baseUrl}/mds.pdf`, `${baseUrl}/mds-1.pdf`, `${baseUrl}/mds-2.pdf`, `${baseUrl}/mds-3.pdf`, `${baseUrl}/md.pdf`, `${baseUrl}/ms.pdf`, `${baseUrl}/ad.pdf`, `${baseUrl}/mds-final.pdf`],
      },
      {
        slug: source.slug,
        year: source.year,
        event_type: 'singles',
        draw_type: 'qualifying',
        pdf_url_candidates: [`${baseUrl}/qs.pdf`, `${baseUrl}/qs-1.pdf`, `${baseUrl}/qs-2.pdf`, `${baseUrl}/q.pdf`, `${baseUrl}/qd.pdf`, `${baseUrl}/qsa.pdf`, `${baseUrl}/qs-final.pdf`],
      },
      {
        slug: source.slug,
        year: source.year,
        event_type: 'doubles',
        draw_type: 'main',
        pdf_url_candidates: [`${baseUrl}/mdd.pdf`, `${baseUrl}/mdd-1.pdf`, `${baseUrl}/mdd-2.pdf`, `${baseUrl}/mdd-3.pdf`, `${baseUrl}/md.pdf`, `${baseUrl}/dd.pdf`, `${baseUrl}/mdd-final.pdf`],
      },
    ];
    if (source.level === 'atp_500') {
      targets.push({ slug: source.slug, year: source.year, event_type: 'doubles', draw_type: 'qualifying', pdf_url_candidates: [`${baseUrl}/qd.pdf`, `${baseUrl}/qd-1.pdf`, `${baseUrl}/qdd.pdf`] });
    }
    return targets;
  });
}

async function getEditionId(slug: string, year: number) {
  const result = await pool.query<{ id: string }>(
    `
    select te.id
    from tournament_editions te
    join tournaments t on t.id = te.tournament_id
    where t.slug = $1
      and te.year = $2
    limit 1
    `,
    [slug, year]
  );

  return result.rows[0]?.id ?? null;
}

async function getEditionTemplate(slug: string): Promise<EditionTemplate | null> {
  const result = await pool.query<EditionTemplate>(
    `
    select
      te.tournament_id,
      te.week,
      te.start_date,
      te.end_date,
      te.level,
      te.surface,
      te.indoor,
      te.source,
      te.source_url
    from tournament_editions te
    join tournaments t on t.id = te.tournament_id
    where t.slug = $1
      and te.status = 'held'
    order by te.year desc
    limit 1
    `,
    [slug]
  );

  return result.rows[0] ?? null;
}

async function createHistoricalEditionFromTemplate(slug: string, year: number) {
  const template = await getEditionTemplate(slug);

  if (!template) return null;

  const result = await pool.query<{ id: string }>(
    `
    insert into tournament_editions (
      tournament_id,
      year,
      week,
      start_date,
      end_date,
      level,
      surface,
      indoor,
      source,
      source_url,
      status,
      updated_at
    )
    values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'held', now())
    on conflict (tournament_id, year)
    do update set
      updated_at = now()
    returning id
    `,
    [
      template.tournament_id,
      year,
      template.week,
      shiftDateToYear(template.start_date, year),
      shiftDateToYear(template.end_date, year),
      template.level,
      template.surface,
      template.indoor,
      template.source,
      template.source_url,
    ]
  );

  return result.rows[0]?.id ?? null;
}

async function getOrCreateEditionId(slug: string, year: number) {
  const existingEditionId = await getEditionId(slug, year);
  if (existingEditionId) return existingEditionId;

  return createHistoricalEditionFromTemplate(slug, year);
}

async function upsertCutoffSnapshot(
  target: PdfImportTarget,
  editionId: string,
  parsed: Awaited<ReturnType<typeof fetchAndParseOfficialPdfCutoff>>,
  importedPdfUrl: string,
  anomalyReason: string | null = null
) {
  await ensureByesColumn();
  await pool.query(
    `
    insert into cutoff_snapshots (
      tournament_edition_id,
      event_type,
      draw_type,
      source_type,
      last_direct_acceptance_rank,
      last_direct_acceptance_player_name,
      last_alternate_rank,
      last_alternate_player_name,
      challenger_doubles_advanced_cut_rank,
      challenger_doubles_advanced_team_name,
      challenger_doubles_onsite_cut_rank,
      challenger_doubles_onsite_team_name,
      parsed_at,
      parser_version,
      source_notes,
      alternate_entries_count,
      lucky_loser_count,
      byes_count,
      updated_at
    )
    values (
      $1,
      $2,
      $3,
      'official_pdf',
      $4,
      $5,
      null,
      null,
      $6,
      null,
      $7,
      null,
      now(),
      'official-pdf-bottom-left-v4',
      $8,
      $9,
      $10,
      $11,
      now()
    )
    on conflict (tournament_edition_id, event_type, draw_type)
    do update set
      -- When the fresh parse has no rank (blank LDA footer) or the rank was
      -- rejected as anomalous, preserve the existing cut + source_notes
      -- (likely a manual /api/set-cut value) and only refresh ALT/LL +
      -- parser metadata. Otherwise do the full destructive upsert.
      source_type = case when excluded.last_direct_acceptance_rank is null
                         and excluded.challenger_doubles_advanced_cut_rank is null
                         and excluded.challenger_doubles_onsite_cut_rank is null
                         then cutoff_snapshots.source_type
                         else excluded.source_type end,
      last_direct_acceptance_rank = case when excluded.last_direct_acceptance_rank is null
                         and excluded.challenger_doubles_advanced_cut_rank is null
                         and excluded.challenger_doubles_onsite_cut_rank is null
                         then cutoff_snapshots.last_direct_acceptance_rank
                         else excluded.last_direct_acceptance_rank end,
      last_direct_acceptance_player_name = case when excluded.last_direct_acceptance_rank is null
                         and excluded.challenger_doubles_advanced_cut_rank is null
                         and excluded.challenger_doubles_onsite_cut_rank is null
                         then cutoff_snapshots.last_direct_acceptance_player_name
                         else excluded.last_direct_acceptance_player_name end,
      challenger_doubles_advanced_cut_rank = case when excluded.last_direct_acceptance_rank is null
                         and excluded.challenger_doubles_advanced_cut_rank is null
                         and excluded.challenger_doubles_onsite_cut_rank is null
                         then cutoff_snapshots.challenger_doubles_advanced_cut_rank
                         else excluded.challenger_doubles_advanced_cut_rank end,
      challenger_doubles_onsite_cut_rank = case when excluded.last_direct_acceptance_rank is null
                         and excluded.challenger_doubles_advanced_cut_rank is null
                         and excluded.challenger_doubles_onsite_cut_rank is null
                         then cutoff_snapshots.challenger_doubles_onsite_cut_rank
                         else excluded.challenger_doubles_onsite_cut_rank end,
      source_notes = case when excluded.last_direct_acceptance_rank is null
                         and excluded.challenger_doubles_advanced_cut_rank is null
                         and excluded.challenger_doubles_onsite_cut_rank is null
                         then cutoff_snapshots.source_notes
                         else excluded.source_notes end,
      parsed_at = excluded.parsed_at,
      parser_version = excluded.parser_version,
      alternate_entries_count = greatest(excluded.alternate_entries_count, coalesce(cutoff_snapshots.alternate_entries_count, 0)),
      lucky_loser_count = excluded.lucky_loser_count,
      -- A parse with no rank at all keeps the earlier byes, like it keeps the earlier cut.
      byes_count = case when excluded.last_direct_acceptance_rank is null
                         and excluded.challenger_doubles_advanced_cut_rank is null
                         and excluded.challenger_doubles_onsite_cut_rank is null
                         then coalesce(excluded.byes_count, cutoff_snapshots.byes_count)
                         else excluded.byes_count end,
      updated_at = now()
    `,
    [
      editionId,
      target.event_type,
      target.draw_type,
      parsed.last_direct_acceptance_rank,
      parsed.last_direct_acceptance_name,
      parsed.challenger_doubles_advanced_cut_rank,
      parsed.challenger_doubles_onsite_cut_rank,
      `Official PDF: ${importedPdfUrl}. Raw Last Direct Acceptance: ${parsed.raw_last_direct_acceptance ?? 'not found'}. Historical edition row may be generated from current calendar metadata when no exact historical calendar row exists yet.${anomalyReason ? ` ${ANOMALY_TAG}: ${anomalyReason}` : ''}`,
      parsed.alternate_entries_count,
      parsed.lucky_loser_count,
      // The box's own "Byes (N)" wins. Otherwise a draw with open places was not full, so nobody was cut
      // even if the box still names a lowest acceptance. Qualifying draws never seed byes; main draws
      // only count on Challenger sheets (ATP 28-player draws seed byes by design).
      parsed.byes_count ??
        (parsed.open_places && (target.draw_type === 'qualifying' || parsed.is_challenger_sheet)
          ? parsed.open_places
          : null),
    ]
  );
}

export async function GET(request: NextRequest) {
  const importedWithCuts = [];
  const importedNullCuts = [];
  const skippedNoPdf = [];
  const failed = [];

  let requestedYear: number;

  try {
    requestedYear = getRequestedYear(request);
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Invalid year' },
      { status: 400 }
    );
  }

  const atpOnly = request.nextUrl.searchParams.get('atpOnly') === 'true';
  const limit = Math.min(Number(request.nextUrl.searchParams.get('limit') ?? '50'), 200);
  const offset = Number(request.nextUrl.searchParams.get('offset') ?? '0');

  const editionSlugs = await getEditionSlugsForYear(requestedYear);
  const dbFallbackCodes = await getCodesFromEditionSourceUrls(requestedYear);

  // Build the full code map: static data (all years, most recent per slug) + DB source_url fallback.
  // Static takes precedence; within static, prefer the most recent edition year.
  const knownCodeBySlug = new Map<string, string>(dbFallbackCodes);
  const staticBest = new Map<string, { code: string; year: number }>();
  for (const entry of ALL_EDITIONS) {
    if (!entry.edition.protennislive_code) continue;
    const cur = staticBest.get(entry.tournament.slug);
    if (!cur || entry.edition.year > cur.year) {
      staticBest.set(entry.tournament.slug, { code: entry.edition.protennislive_code as string, year: entry.edition.year });
    }
  }
  for (const [slug, { code }] of staticBest) {
    knownCodeBySlug.set(slug, code);
  }

  const missingCodeMappings = editionSlugs
    .filter((edition: { slug: string; level: string }) => {
      const normalizedLevel = normalizeLevel(edition.level);
      if (!normalizedLevel) return false;
      if (atpOnly && !ATP_TOUR_LEVELS.includes(normalizedLevel)) return false;
      return !knownCodeBySlug.has(edition.slug);
    })
    .map((edition: { slug: string; level: string }) => ({ slug: edition.slug, level: edition.level }));

  const startDateBySlug = new Map<string, string | Date | null>(
    editionSlugs.map((e) => [e.slug, e.start_date])
  );
  const officialPdfSources = buildOfficialPdfSources(
    requestedYear,
    atpOnly,
    dbFallbackCodes,
    startDateBySlug
  );
  const allTargets = buildPdfImportTargets(officialPdfSources);
  // Optional &slug=foo narrows the import to a single tournament — useful when
  // you need to re-parse one event's cuts (e.g. a row that shows obviously
  // wrong values from an older parser version) without churning through every
  // other tournament's PDFs.
  const slugFilter = request.nextUrl.searchParams.get('slug');
  const filteredTargets = slugFilter
    ? allTargets.filter((t) => t.slug === slugFilter)
    : allTargets;
  const pdfImportTargets = filteredTargets.slice(offset, offset + limit);

  const archiveFirst = requestedYear < new Date().getFullYear();

  // 25-second server-side budget prevents Railway/Cloudflare timeouts.
  // The loop checks elapsed time after each target and stops early if needed,
  // returning hasMore=true so the caller can paginate to pick up where we left off.
  const BUDGET_MS = 25_000;
  const startedAt = Date.now();
  let budgetExceeded = false;
  let rateLimited = false;
  let processedCount = 0;

  for (const target of pdfImportTargets) {
    if (Date.now() - startedAt > BUDGET_MS) {
      budgetExceeded = true;
      break;
    }
    // Increment here so skipped and failed targets still advance the offset.
    // Previously this was at the bottom, causing `continue` paths to leave
    // nextOffset stuck at 0 and loop forever on the same target.
    processedCount += 1;
    try {
      let parsed: Awaited<ReturnType<typeof fetchAndParseOfficialPdfCutoff>> | null = null;
      let importedPdfUrl: string | null = null;
      let refused = false;
      for (const pdfUrl of target.pdf_url_candidates) {
        try {
          const attempt = await fetchAndParseOfficialPdfCutoff(pdfUrl, archiveFirst);
          const hasRank =
            attempt.last_direct_acceptance_rank !== null ||
            attempt.challenger_doubles_advanced_cut_rank !== null ||
            attempt.challenger_doubles_onsite_cut_rank !== null;
          // A PDF with no rank, no alternates section and no open places in
          // its draw is almost certainly the wrong file (results sheet served
          // at an entry-list URL, blank template, etc.) — keep trying.
          // Otherwise we accept the parse:
          //   - rank present → standard upsert downstream
          //   - rank absent but alternates parsed → refresh ALT/LL while the
          //     existing manual cut stays preserved by the conditional
          //     conflict clause
          //   - rank absent, draw not full (open places) → stored as "not
          //     full", so the draw doesn't read as a missing cut
          if (!isRealDrawSheet(attempt, target.draw_type)) continue;
          parsed = attempt;
          importedPdfUrl = pdfUrl;
          if (hasRank) break;
          // No rank but ALT/LL data — keep trying URLs in case a later
          // candidate actually has the LDA footer too.
        } catch (error) {
          if (isUpstreamRefused(error)) {
            refused = true;
            break;
          }
          // try next candidate URL
        }
      }
      if (!parsed && refused) {
        // The host stopped serving us mid-sweep. Every remaining target would
        // be recorded as having no published PDF, which is how a sweep used to
        // go quiet partway through and still report success. Give the offset
        // back unconsumed so the caller resumes here after a pause.
        rateLimited = true;
        processedCount -= 1;
        break;
      }
      if (!parsed || !importedPdfUrl) {
        skippedNoPdf.push({
          target,
          reason: `No available PDF in: ${target.pdf_url_candidates.join(', ')}`,
        });
        continue;
      }
      const editionId = await getOrCreateEditionId(target.slug, target.year);

      if (!editionId) {
        failed.push({ target, error: 'Tournament row not found for slug.' });
        continue;
      }

      // Reject impossibly-low parses before they overwrite anything. Tokyo
      // 2024 / Paris 2025 had blank LDA footers that the parser was filling
      // with seed-number digits — those now get blocked here.
      const level = getLevelForSlug(target.slug) ?? (await editionLevel(editionId));
      const anomaly = checkRankAnomaly(
        parsed.last_direct_acceptance_rank,
        level,
        target.event_type,
        target.draw_type
      );
      if (anomaly) {
        parsed.last_direct_acceptance_rank = null;
        parsed.last_direct_acceptance_name = null;
      }

      await upsertCutoffSnapshot(target, editionId, parsed, importedPdfUrl, anomaly?.reason ?? null);

      const importedItem = {
        slug: target.slug,
        year: target.year,
        event_type: target.event_type,
        draw_type: target.draw_type,
        pdf_url: importedPdfUrl,
        last_direct_acceptance_rank: parsed.last_direct_acceptance_rank,
        last_direct_acceptance_name: parsed.last_direct_acceptance_name,
        raw_last_direct_acceptance: parsed.raw_last_direct_acceptance,
        challenger_doubles_advanced_cut_rank: parsed.challenger_doubles_advanced_cut_rank,
        challenger_doubles_onsite_cut_rank: parsed.challenger_doubles_onsite_cut_rank,
        alternate_entries_count: parsed.alternate_entries_count,
        lucky_loser_count: parsed.lucky_loser_count,
      };

      if (parsed.last_direct_acceptance_rank == null) {
        importedNullCuts.push(importedItem);
      } else {
        importedWithCuts.push(importedItem);
      }
    } catch (error) {
      failed.push({
        target,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  }

  // If we stopped early due to the time budget, the nextOffset reflects how far we got
  // so the caller can resume from the right position.
  const processedUpTo = offset + processedCount;
  const hasMore = budgetExceeded || rateLimited ? true : processedUpTo < allTargets.length;
  const nextOffset = hasMore ? processedUpTo : null;

  // Bust the 'schedule' tag so /cuts and /tournaments/[slug] show a newly
  // imported cut immediately rather than up to 5 minutes stale -- that gap
  // is what the monday-audit's D2 check kept catching as a page "not
  // showing" data that was actually already in Postgres.
  if (importedWithCuts.length > 0 || importedNullCuts.length > 0) {
    try {
      revalidateTag('schedule');
    } catch {
      // revalidateTag can throw outside the cache runtime; safe to swallow.
    }
  }

  return NextResponse.json({
    ok: true,
    year: requestedYear,
    atpOnly,
    sourceCount: officialPdfSources.length,
    totalTargets: allTargets.length,
    offset,
    limit,
    pageSize: pdfImportTargets.length,
    processedCount,
    budgetExceeded,
    // The host stopped serving us and the sweep stopped rather than recording
    // the rest of the page as having no PDF. The caller should wait before
    // resuming from nextOffset; the targets it covers are untouched.
    rateLimited,
    hasMore,
    nextOffset,
    importedWithCutsCount: importedWithCuts.length,
    importedNullCutsCount: importedNullCuts.length,
    skippedNoPdfCount: skippedNoPdf.length,
    failedCount: failed.length,
    importedWithCuts,
    importedNullCuts,
    skippedNoPdf,
    failed,
    missing_code_mappings: missingCodeMappings,
  });
}
