import { NextRequest, NextResponse } from 'next/server';
import { pool, ensureByesColumn } from '@/lib/db';
import { ALL_EDITIONS } from '@/lib/tournament-data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Manual cut setter — for cuts found by hand (e.g. ATP PlayerZone) when the
// official draw-sheet PDF doesn't print a "LAST DIRECT ACCEPTANCE" line, so the
// automatic parser can't extract one (or extracted garbage).
//
// It overwrites ONLY the last_direct_acceptance_rank (+ name/source metadata)
// on the matching cutoff_snapshots row. It deliberately leaves
// alternate_entries_count, lucky_loser_count and last_alternate_* untouched so
// the ALT/LL figures parsed from the real draw PDFs survive.
//
// Usage:
//   GET /api/set-cut
//     ?slug=bnp-paribas-fortis-european-open-brussels
//     &year=2025
//     &cuts=singles:main:89,singles:qualifying:163,doubles:main:163
//     &notes=ATP%20PlayerZone%202025%20cut-offs%20(post-withdrawal%20number)
//     &apply=true            (omit for a dry run)
//
// Each cut is "event:draw:rank" — event in {singles,doubles}, draw in
// {main,qualifying}, rank a positive integer, or "none" to clear a cut the
// parser mis-read off a sheet whose Last Direct Acceptance box is empty (the
// row, its ALT/LL counts and its PDF link stay).

type ParsedCut = { event_type: 'singles' | 'doubles'; draw_type: 'main' | 'qualifying'; rank: number | null };

function parseCuts(raw: string): { cuts: ParsedCut[]; error: string | null } {
  const cuts: ParsedCut[] = [];
  for (const piece of raw.split(',').map((p) => p.trim()).filter(Boolean)) {
    const [event, draw, rankStr] = piece.split(':').map((p) => p.trim().toLowerCase());
    if (event !== 'singles' && event !== 'doubles') return { cuts: [], error: `bad event in "${piece}" (use singles|doubles)` };
    if (draw !== 'main' && draw !== 'qualifying') return { cuts: [], error: `bad draw in "${piece}" (use main|qualifying)` };
    const rank = rankStr === 'none' ? null : Number(rankStr);
    if (rank !== null && (!Number.isInteger(rank) || rank < 1)) {
      return { cuts: [], error: `bad rank in "${piece}" (use a positive integer or none)` };
    }
    cuts.push({ event_type: event, draw_type: draw, rank });
  }
  return { cuts, error: null };
}

// Build the canonical ProTennisLive draw-sheet URL for a given (slug, year,
// event, draw). Used so manual cuts still carry a "PDF source" link on the
// tournament page — the page's sourceHref() regex extracts the first
// https://...pdf it finds inside source_notes.
function getPtlCodeForSlug(slug: string): string | null {
  let bestCode: string | null = null;
  let bestYear = -Infinity;
  for (const entry of ALL_EDITIONS) {
    if (entry.tournament.slug !== slug) continue;
    if (!entry.edition.protennislive_code) continue;
    if (entry.edition.year > bestYear) {
      bestYear = entry.edition.year;
      bestCode = entry.edition.protennislive_code;
    }
  }
  return bestCode;
}

function ptlPdfUrlFor(code: string, year: number, event: 'singles' | 'doubles', draw: 'main' | 'qualifying'): string {
  const base = `https://www.protennislive.com/posting/${year}/${code}`;
  // The most common PTL filename convention. Some tournaments use variants
  // (md/ms/ad/dd) but mds/qs/mdd/qdd cover the overwhelming majority — that's
  // enough for "PDF source" to land the viewer on the right draw sheet.
  if (event === 'singles' && draw === 'main') return `${base}/mds.pdf`;
  if (event === 'singles' && draw === 'qualifying') return `${base}/qs.pdf`;
  if (event === 'doubles' && draw === 'main') return `${base}/mdd.pdf`;
  return `${base}/qdd.pdf`;
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const slug = params.get('slug');
  const year = Number(params.get('year'));
  const cutsRaw = params.get('cuts');
  const realCutsRaw = params.get('realcuts');
  // `byes` records a draw that was not full ("Byes (2)" in the sheet's box): no
  // cut exists, so the page shows "2 byes · draw not full" instead of a blank.
  const byesRaw = params.get('byes');
  // `unranked` marks draws where an alternate who got in has no singles ranking, so the cut after alts is
  // "unranked": unranked=singles:qualifying,doubles:main (or event:draw:none to clear the flag).
  const unrankedRaw = params.get('unranked');
  // `altinfo` stores who got in as an alternate: altinfo=singles:main:275:311 (best:lowest ranking, combined
  // ranking for doubles) or event:draw:none to clear. last_alternate_rank (the cut after alts) is set only when
  // the lowest alt ranks below the last direct acceptance (for Challenger doubles, below both Adv and on-site).
  const altInfoRaw = params.get('altinfo');
  const notes = params.get('notes') ?? '';
  const apply = params.get('apply') === 'true';

  if (!slug || !Number.isInteger(year) || (!cutsRaw && !realCutsRaw && !byesRaw && !unrankedRaw && !altInfoRaw)) {
    return NextResponse.json(
      {
        ok: false,
        error:
          'Required: slug, year, and at least one of cuts= or realcuts= (event:draw:rank[,...]); optional notes, apply=true',
      },
      { status: 400 }
    );
  }

  // `cuts` sets the direct-acceptance rank; `realcuts` sets last_alternate_rank
  // — the hand-sourced "real" rank that ultimately made the main draw after
  // alternates/withdrawals (e.g. Newport: direct 340 but 550 actually got in).
  const { cuts, error } = cutsRaw ? parseCuts(cutsRaw) : { cuts: [], error: null };
  const { cuts: byesCuts, error: byesError } = byesRaw ? parseCuts(byesRaw) : { cuts: [], error: null };
  if (byesError || byesCuts.some((b) => b.rank === null)) {
    return NextResponse.json({ ok: false, error: byesError ?? 'byes needs a count (event:draw:N)' }, { status: 400 });
  }
  if (error) return NextResponse.json({ ok: false, error }, { status: 400 });
  const { cuts: realCuts, error: realError } = realCutsRaw
    ? parseCuts(realCutsRaw)
    : { cuts: [], error: null };
  if (realError) return NextResponse.json({ ok: false, error: realError }, { status: 400 });

  // Look up the existing (slug, year) edition. If none exists yet — common
  // for historical years where we only have the canonical 2026 entry in
  // tournament-data.ts — clone the most recent edition for the same slug
  // as a template. Same pattern import-pdf-direct uses. ALT/LL counts on
  // the new row start at 0 (manual cut, no PDF parsed). Year-shifting the
  // start_date keeps the schedule grouping/week math correct.
  let editionResult = await pool.query<{ id: string; name: string; city: string }>(
    `select te.id, t.name, t.city
     from tournament_editions te
     join tournaments t on t.id = te.tournament_id
     where t.slug = $1 and te.year = $2
     limit 1`,
    [slug, year]
  );

  let createdFromTemplate = false;
  if (!editionResult.rows[0]) {
    const template = await pool.query<{
      tournament_id: string;
      name: string;
      city: string;
      week: number | null;
      start_date: string | Date | null;
      end_date: string | Date | null;
      level: string;
      surface: string;
      indoor: boolean | null;
      source: string;
      source_url: string | null;
    }>(
      `select te.tournament_id, t.name, t.city, te.week,
              te.start_date, te.end_date,
              te.level, te.surface, te.indoor, te.source, te.source_url
       from tournament_editions te
       join tournaments t on t.id = te.tournament_id
       where t.slug = $1 and te.status = 'held'
       order by te.year desc
       limit 1`,
      [slug]
    );
    const tmpl = template.rows[0];
    if (tmpl) {
      const shiftDate = (raw: string | Date | null): string | null => {
        if (!raw) return null;
        const iso = raw instanceof Date
          ? `${raw.getUTCFullYear()}-${String(raw.getUTCMonth() + 1).padStart(2, '0')}-${String(raw.getUTCDate()).padStart(2, '0')}`
          : String(raw);
        const parts = iso.split('-').map(Number);
        if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
        const [, month, day] = parts;
        return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      };
      const created = await pool.query<{ id: string }>(
        `insert into tournament_editions (
           tournament_id, year, week, start_date, end_date,
           level, surface, indoor, source, source_url, status, updated_at
         ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'held', now())
         on conflict (tournament_id, year) do update set updated_at = now()
         returning id`,
        [
          tmpl.tournament_id, year, tmpl.week,
          shiftDate(tmpl.start_date), shiftDate(tmpl.end_date),
          tmpl.level, tmpl.surface, tmpl.indoor, tmpl.source, tmpl.source_url,
        ]
      );
      const newId = created.rows[0]?.id;
      if (newId) {
        editionResult = {
          ...editionResult,
          rows: [{ id: newId, name: tmpl.name, city: tmpl.city }],
        };
        createdFromTemplate = true;
      }
    }
  }

  if (!editionResult.rows[0]) {
    // Help the operator find the right slug: surface same-year editions that
    // share any token with the requested slug.
    const tokens = slug.split('-').filter((t) => t.length > 2);
    const suggestions = await pool.query<{ slug: string; name: string; city: string }>(
      `select distinct t.slug, t.name, t.city
       from tournament_editions te
       join tournaments t on t.id = te.tournament_id
       where te.year = $1
         and (${tokens.map((_, i) => `t.slug ilike $${i + 2}`).join(' or ') || 'false'})
       order by t.slug
       limit 20`,
      [year, ...tokens.map((t) => `%${t}%`)]
    );
    return NextResponse.json(
      {
        ok: false,
        error: `No ${year} edition found for slug "${slug}" and no template available to create one from.`,
        didYouMean: suggestions.rows,
      },
      { status: 404 }
    );
  }

  const editionId = editionResult.rows[0].id;
  const results: Array<Record<string, unknown>> = [];

  for (const cut of cuts) {
    const before = await pool.query<{
      last_direct_acceptance_rank: number | null;
      last_direct_acceptance_player_name: string | null;
      alternate_entries_count: number | null;
      lucky_loser_count: number | null;
    }>(
      `select last_direct_acceptance_rank, last_direct_acceptance_player_name,
              alternate_entries_count, lucky_loser_count
       from cutoff_snapshots
       where tournament_edition_id = $1 and event_type = $2 and draw_type = $3`,
      [editionId, cut.event_type, cut.draw_type]
    );

    const existed = before.rows.length > 0;
    const ptlCode = getPtlCodeForSlug(slug);
    const pdfUrl = ptlCode ? ptlPdfUrlFor(ptlCode, year, cut.event_type, cut.draw_type) : null;
    const baseNotes =
      notes ||
      (cut.rank === null
        ? `Cut cleared via set-cut: ${cut.event_type} ${cut.draw_type} (the draw sheet prints no last direct acceptance).`
        : `Manual cut set via set-cut: ${cut.event_type} ${cut.draw_type} = ${cut.rank}.`);
    // Append the draw-sheet URL so the tournament page's "PDF source" link
    // keeps working after a manual override (sourceHref greps source_notes
    // for an https://...pdf URL). If we couldn't resolve a PTL code from
    // tournament-data.ts, source_notes is just baseNotes — no link rendered.
    const sourceNotes = pdfUrl ? `${baseNotes} | Draw sheet: ${pdfUrl}` : baseNotes;

    // Clearing only makes sense on a row that exists; never insert an empty one.
    const nothingToClear = cut.rank === null && !existed;
    if (apply && !nothingToClear) {
      if (existed) {
        // Update ONLY the direct-acceptance cut; preserve ALT/LL fields.
        await pool.query(
          `update cutoff_snapshots
           set last_direct_acceptance_rank = $4,
               last_direct_acceptance_player_name = null,
               source_type = 'manual_playerzone_v1',
               parser_version = 'manual',
               source_notes = $5,
               -- A new cut that is neither stored Challenger figure makes both stale.
               challenger_doubles_advanced_cut_rank = case
                 when $4::int in (challenger_doubles_advanced_cut_rank, challenger_doubles_onsite_cut_rank)
                 then challenger_doubles_advanced_cut_rank end,
               challenger_doubles_onsite_cut_rank = case
                 when $4::int in (challenger_doubles_advanced_cut_rank, challenger_doubles_onsite_cut_rank)
                 then challenger_doubles_onsite_cut_rank end,
               updated_at = now()
           where tournament_edition_id = $1 and event_type = $2 and draw_type = $3`,
          [editionId, cut.event_type, cut.draw_type, cut.rank, sourceNotes]
        );
      } else {
        await pool.query(
          `insert into cutoff_snapshots (
             tournament_edition_id, event_type, draw_type, source_type,
             last_direct_acceptance_rank, last_direct_acceptance_player_name,
             alternate_entries_count, lucky_loser_count,
             parsed_at, parser_version, source_notes, updated_at
           )
           values ($1, $2, $3, 'manual_playerzone_v1', $4, null, null, 0, now(), 'manual', $5, now())`,
          [editionId, cut.event_type, cut.draw_type, cut.rank, sourceNotes]
        );
      }
    }

    results.push({
      event: cut.event_type,
      draw: cut.draw_type,
      newRank: cut.rank,
      previousRank: before.rows[0]?.last_direct_acceptance_rank ?? null,
      preservedAlternates: before.rows[0]?.alternate_entries_count ?? null,
      preservedLuckyLosers: before.rows[0]?.lucky_loser_count ?? null,
      rowExisted: existed,
      action: nothingToClear
        ? 'no-row'
        : apply
          ? cut.rank === null
            ? 'cleared'
            : existed
              ? 'updated'
              : 'inserted'
          : cut.rank === null
            ? 'would-clear'
            : 'preview',
    });
  }

  // Real (after-alternates) main-draw cuts → last_alternate_rank. Updates the
  // existing row only; the direct cut should already be on record (set it via
  // `cuts` in the same call if not). Leaves source_notes / PDF link intact.
  const realResults: Array<Record<string, unknown>> = [];
  for (const rc of realCuts) {
    const before = await pool.query<{
      last_alternate_rank: number | null;
      last_direct_acceptance_rank: number | null;
    }>(
      `select last_alternate_rank, last_direct_acceptance_rank
       from cutoff_snapshots
       where tournament_edition_id = $1 and event_type = $2 and draw_type = $3`,
      [editionId, rc.event_type, rc.draw_type]
    );
    const existed = before.rows.length > 0;

    if (apply && existed) {
      await pool.query(
        `update cutoff_snapshots
         set last_alternate_rank = $4,
             last_alternate_player_name = null,
             updated_at = now()
         where tournament_edition_id = $1 and event_type = $2 and draw_type = $3`,
        [editionId, rc.event_type, rc.draw_type, rc.rank]
      );
    }

    realResults.push({
      event: rc.event_type,
      draw: rc.draw_type,
      realRank: rc.rank,
      previousRealRank: before.rows[0]?.last_alternate_rank ?? null,
      directRank: before.rows[0]?.last_direct_acceptance_rank ?? null,
      rowExisted: existed,
      action: apply
        ? existed
          ? 'updated'
          : 'skipped — no row yet; set the direct cut first via cuts='
        : 'preview',
    });
  }

  const altInfoResults: Array<Record<string, unknown>> = [];
  if (altInfoRaw) {
    await ensureByesColumn();
    for (const piece of altInfoRaw.split(',').map((x) => x.trim()).filter(Boolean)) {
      const [ev, dr, a, b] = piece.split(':').map((x) => x.trim().toLowerCase());
      if ((ev !== 'singles' && ev !== 'doubles') || (dr !== 'main' && dr !== 'qualifying')) continue;
      const clear = a === 'none';
      const best = clear ? null : Number(a);
      const lowest = clear ? null : Number(b);
      if (!clear && (!Number.isInteger(best) || !Number.isInteger(lowest) || (best as number) < 1 || (lowest as number) < (best as number))) continue;
      const row = await pool.query<{ rank: number | null; adv: number | null; onsite: number | null; prev: number | null }>(
        `select last_direct_acceptance_rank as rank, challenger_doubles_advanced_cut_rank as adv,
                challenger_doubles_onsite_cut_rank as onsite, coalesce(after_alt_rank, last_alternate_rank) as prev
         from cutoff_snapshots where tournament_edition_id = $1 and event_type = $2 and draw_type = $3`,
        [editionId, ev, dr]
      );
      const r = row.rows[0];
      const floor = r ? Math.max(r.rank ?? 0, r.adv ?? 0, r.onsite ?? 0) : 0;
      const afterAlt = lowest != null && floor > 0 && lowest > floor ? lowest : null;
      if (apply && r) {
        await pool.query(
          // A value computed earlier into last_alternate_rank moves out; a hand-sourced one stays.
          `update cutoff_snapshots set alt_best_rank = $4, alt_lowest_rank = $5, after_alt_rank = $6,
                  last_alternate_rank = case when last_alternate_rank is not distinct from alt_lowest_rank
                                             then null else last_alternate_rank end,
                  updated_at = now()
           where tournament_edition_id = $1 and event_type = $2 and draw_type = $3`,
          [editionId, ev, dr, best, lowest, afterAlt]
        );
      }
      altInfoResults.push({ event: ev, draw: dr, best, lowest, floor, afterAlt, previousAfterAlt: r?.prev ?? null, rowExisted: Boolean(r), action: r ? (apply ? 'altinfo-set' : 'would-set-altinfo') : 'no-row' });
    }
  }

  const unrankedResults: Array<Record<string, unknown>> = [];
  if (unrankedRaw) {
    await ensureByesColumn();
    for (const piece of unrankedRaw.split(',').map((x) => x.trim()).filter(Boolean)) {
      const [ev, dr, flag] = piece.split(':').map((x) => x.trim().toLowerCase());
      if ((ev !== 'singles' && ev !== 'doubles') || (dr !== 'main' && dr !== 'qualifying')) continue;
      const value = flag !== 'none';
      const exists = await pool.query(
        `select 1 from cutoff_snapshots where tournament_edition_id = $1 and event_type = $2 and draw_type = $3`,
        [editionId, ev, dr]
      );
      if (apply && exists.rowCount) {
        await pool.query(
          `update cutoff_snapshots set alt_unranked = $4, updated_at = now()
           where tournament_edition_id = $1 and event_type = $2 and draw_type = $3`,
          [editionId, ev, dr, value]
        );
      }
      unrankedResults.push({ event: ev, draw: dr, unranked: value, rowExisted: Boolean(exists.rowCount), action: exists.rowCount ? (apply ? 'unranked-set' : 'would-set-unranked') : 'no-row' });
    }
  }

  const byesResults: Array<Record<string, unknown>> = [];
  if (byesCuts.length > 0) await ensureByesColumn();
  for (const b of byesCuts) {
    const before = await pool.query<{ last_direct_acceptance_rank: number | null; byes_count: number | null }>(
      `select last_direct_acceptance_rank, byes_count
       from cutoff_snapshots
       where tournament_edition_id = $1 and event_type = $2 and draw_type = $3`,
      [editionId, b.event_type, b.draw_type]
    );
    const existed = before.rows.length > 0;
    if (apply && existed) {
      await pool.query(
        `update cutoff_snapshots
         set byes_count = $4,
             last_direct_acceptance_rank = null,
             last_direct_acceptance_player_name = null,
             source_type = 'manual_playerzone_v1',
             parser_version = 'manual',
             source_notes = coalesce(nullif($5, ''), source_notes),
             updated_at = now()
         where tournament_edition_id = $1 and event_type = $2 and draw_type = $3`,
        [editionId, b.event_type, b.draw_type, b.rank, notes]
      );
    }
    byesResults.push({
      event: b.event_type,
      draw: b.draw_type,
      byes: b.rank,
      previousRank: before.rows[0]?.last_direct_acceptance_rank ?? null,
      previousByes: before.rows[0]?.byes_count ?? null,
      rowExisted: existed,
      action: existed ? (apply ? 'byes-set' : 'would-set-byes') : 'no-row',
    });
  }

  return NextResponse.json({
    ok: true,
    apply,
    createdHistoricalEdition: createdFromTemplate,
    slug,
    year,
    tournament: editionResult.rows[0].name,
    city: editionResult.rows[0].city,
    cuts: results,
    realCuts: realResults,
    byes: byesResults,
    unranked: unrankedResults,
    altInfo: altInfoResults,
    message: apply
      ? 'Cut(s) set; ALT/LL preserved.'
      : 'Dry run. Append &apply=true to write.',
  });
}
